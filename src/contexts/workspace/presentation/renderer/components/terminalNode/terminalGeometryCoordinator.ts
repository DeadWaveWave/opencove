import type { Terminal } from '@xterm/xterm'
import type {
  AppErrorCode,
  TerminalGeometryAuthority,
  TerminalGeometryCommitReason,
  TerminalGeometryCommitResult,
} from '@shared/contracts/dto'
import { OpenCoveAppError } from '@shared/errors/appError'

type GateListener = () => void

/** Diagnostics only: the code, never the message, params or details (they can hold paths). */
function describeGeometryCommitError(error: unknown): {
  kind: 'error'
  name: string
  code: AppErrorCode | null
} {
  return {
    kind: 'error',
    name: error instanceof Error ? error.name : typeof error,
    code: error instanceof OpenCoveAppError ? error.code : null,
  }
}

/** What the last failed geometry commit asked for and how it ended; diagnostics only. */
export type TerminalGeometryFailureRecord = {
  reason: TerminalGeometryCommitReason | null
  cols: number | null
  rows: number | null
  outcome:
    | { kind: 'result'; status: string }
    | { kind: 'error'; name: string; code: AppErrorCode | null }
    | null
  sinceDomainStartMs: number
}

type TerminalGeometryCommitRequestNote = {
  cols: number
  rows: number
  reason: TerminalGeometryCommitReason
}

type TerminalGeometryCoordinatorState = {
  nextRevision: number
  pendingRevision: number | null
  pendingOperationId: string | null
  acceptedRevision: number | null
  authorityEpoch: number | null
  /** The one truth of "the last commit was not confirmed"; the notice and diagnostics read it. */
  failure: TerminalGeometryFailureRecord | null
  domainStartedAt: number
  pendingRequestNote: TerminalGeometryCommitRequestNote | null
  pendingResultStatus: string | null
  listeners: Set<GateListener>
  acceptedGeometryListeners: Set<GateListener>
  snapshotApplication: { pendingGeometry: (() => void) | null } | null
  /** Per session: whether its pty.attach has settled. Commits for a session wait for it. */
  attachGates: Map<
    string,
    {
      result: TerminalGeometryAttachOutcome | null
      outcome: Promise<TerminalGeometryAttachOutcome>
    }
  >
}

export type TerminalGeometryAttachOutcome = 'attached' | 'dropped'

const terminalGeometryStates = new WeakMap<Terminal, TerminalGeometryCoordinatorState>()

function getTerminalGeometryState(terminal: Terminal): TerminalGeometryCoordinatorState {
  const existing = terminalGeometryStates.get(terminal)
  if (existing) {
    return existing
  }

  const created: TerminalGeometryCoordinatorState = {
    nextRevision: 0,
    pendingRevision: null,
    pendingOperationId: null,
    acceptedRevision: null,
    authorityEpoch: null,
    failure: null,
    domainStartedAt: performance.now(),
    pendingRequestNote: null,
    pendingResultStatus: null,
    listeners: new Set(),
    acceptedGeometryListeners: new Set(),
    snapshotApplication: null,
    attachGates: new Map(),
  }
  terminalGeometryStates.set(terminal, created)
  return created
}

function notifyGateListeners(state: TerminalGeometryCoordinatorState): void {
  state.listeners.forEach(listener => {
    listener()
  })
}

function normalizeGeometryRevision(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }

  const normalized = Math.floor(value)
  return normalized > 0 ? normalized : null
}

export function beginTerminalGeometryCommit(terminal: Terminal): number {
  const state = getTerminalGeometryState(terminal)
  state.nextRevision += 1
  state.pendingRevision = state.nextRevision
  // Main can still hold an earlier renderer's pending ACK after this page reloads.
  state.pendingOperationId = `renderer-geometry-${crypto.randomUUID()}`
  state.pendingRequestNote = null
  state.pendingResultStatus = null
  return state.pendingRevision
}

export function getTerminalGeometryCommitRequest(
  terminal: Terminal,
  geometryRevision: number,
): {
  operationId: string
  baseGeometryRevision: number | null
  authorityEpoch: number | null
} | null {
  const state = getTerminalGeometryState(terminal)
  if (state.pendingRevision !== geometryRevision || !state.pendingOperationId) {
    return null
  }

  return {
    operationId: state.pendingOperationId,
    baseGeometryRevision: state.acceptedRevision,
    authorityEpoch: state.authorityEpoch,
  }
}

export function isTerminalGeometryCommitCurrent(
  terminal: Terminal,
  geometryRevision: number,
): boolean {
  const state = getTerminalGeometryState(terminal)
  return state.pendingRevision === geometryRevision
}

export function initializeTerminalGeometryCommitBaseline(
  terminal: Terminal,
  input: {
    geometryRevision?: number | null
    authority?: TerminalGeometryAuthority | null
  },
): void {
  const state = getTerminalGeometryState(terminal)
  const authorityEpoch = input.authority?.epoch
  state.authorityEpoch =
    typeof authorityEpoch === 'number' &&
    Number.isSafeInteger(authorityEpoch) &&
    authorityEpoch >= 0
      ? authorityEpoch
      : null
  markTerminalGeometryAccepted(terminal, input.geometryRevision)
}

export function markTerminalGeometryAccepted(
  terminal: Terminal,
  geometryRevision?: number | null,
): void {
  const state = getTerminalGeometryState(terminal)
  const acceptedRevision = normalizeGeometryRevision(geometryRevision)

  if (acceptedRevision !== null) {
    if (state.acceptedRevision !== null && acceptedRevision < state.acceptedRevision) {
      return
    }

    state.acceptedRevision = acceptedRevision
    state.acceptedGeometryListeners.forEach(listener => listener())
  }
}

export function resetTerminalGeometryRevisionDomain(terminal: Terminal): void {
  const state = getTerminalGeometryState(terminal)
  const hadPendingCommit = state.pendingRevision !== null
  state.pendingRevision = null
  state.pendingOperationId = null
  state.acceptedRevision = null
  state.authorityEpoch = null
  state.failure = null
  state.pendingRequestNote = null
  state.pendingResultStatus = null
  state.domainStartedAt = performance.now()
  state.snapshotApplication = null
  if (hadPendingCommit) {
    notifyGateListeners(state)
  }
}

/**
 * Main resizes only sessions it tracks, and a restored session is tracked by the renderer's attach.
 * So a commit for `sessionId` must not be sent before this attach resolves (a rejected attach
 * drops the commits already waiting). The gate is keyed by session: a Terminal reused for another session never inherits it.
 */
export function registerTerminalGeometryAttach(
  terminal: Terminal,
  sessionId: string,
  attachPromise: Promise<unknown>,
): void {
  const gate = {
    result: null as TerminalGeometryAttachOutcome | null,
    outcome: attachPromise.then(
      (): TerminalGeometryAttachOutcome => 'attached',
      (): TerminalGeometryAttachOutcome => 'dropped',
    ),
  }
  const { attachGates } = getTerminalGeometryState(terminal)
  void gate.outcome.then(result => {
    gate.result = result
    // A rejection drops only the commits already waiting; it never blocks later ones (other
    // clients re-attach without a renderer promise). A newer registration for the session wins.
    if (result === 'dropped' && attachGates.get(sessionId) === gate) {
      attachGates.delete(sessionId)
    }
  })
  attachGates.set(sessionId, gate)
}

/** True while a registered attach for this session has not settled. */
export function isTerminalGeometryAttachPending(terminal: Terminal, sessionId: string): boolean {
  const gate = getTerminalGeometryState(terminal).attachGates.get(sessionId)
  return gate !== undefined && gate.result === null
}

/**
 * Resolves once the session's attach settled. A session with no registration passes at once: the
 * only non-empty-session mount path (the runtime session) registers synchronously with its terminal.
 */
export async function waitForTerminalGeometryAttach(
  terminal: Terminal,
  sessionId: string,
): Promise<TerminalGeometryAttachOutcome> {
  return (
    (await getTerminalGeometryState(terminal).attachGates.get(sessionId)?.outcome) ?? 'attached'
  )
}

export function getAcceptedTerminalGeometryRevision(terminal: Terminal): number | null {
  return getTerminalGeometryState(terminal).acceptedRevision
}

/** Keep a snapshot's parser write and its geometry together across async writes. */
export function beginTerminalSnapshotApplication(
  terminal: Terminal,
): (applyPending: boolean) => void {
  const state = getTerminalGeometryState(terminal)
  if (state.snapshotApplication) {
    throw new Error('Terminal snapshot application is already in progress')
  }
  const application = { pendingGeometry: null as (() => void) | null }
  state.snapshotApplication = application
  return applyPending => {
    if (state.snapshotApplication !== application) {
      return
    }
    state.snapshotApplication = null
    if (applyPending) {
      application.pendingGeometry?.()
    }
  }
}

/** ACK/event revisions advance immediately; physical resize waits for parser commit. */
export function applyTerminalGeometryMutation(
  terminal: Terminal,
  mutation: () => void,
  revision?: number | null,
): void {
  const accepted = getAcceptedTerminalGeometryRevision(terminal)
  if (typeof revision === 'number' && accepted !== null && revision < accepted) {
    return
  }
  const guarded = () => {
    const currentRevision = getAcceptedTerminalGeometryRevision(terminal)
    if (typeof revision === 'number' && currentRevision !== null && revision < currentRevision) {
      return
    }
    mutation()
  }
  const application = getTerminalGeometryState(terminal).snapshotApplication
  if (application) {
    application.pendingGeometry = guarded
  } else {
    guarded()
  }
}

export function recordTerminalGeometryCommitResult(
  terminal: Terminal,
  geometryRevision: number,
  result: TerminalGeometryCommitResult,
): boolean {
  const state = getTerminalGeometryState(terminal)
  if (
    state.pendingRevision !== geometryRevision ||
    !state.pendingOperationId ||
    result.operationId !== state.pendingOperationId
  ) {
    return false
  }

  const authorityEpoch = result.authority?.epoch
  const normalizedAuthorityEpoch =
    typeof authorityEpoch === 'number' && Number.isFinite(authorityEpoch) && authorityEpoch >= 0
      ? Math.floor(authorityEpoch)
      : null
  const authorityDomainChanged =
    normalizedAuthorityEpoch !== null && normalizedAuthorityEpoch !== state.authorityEpoch
  const acceptedRevision = normalizeGeometryRevision(result.geometry?.revision)
  if (
    result.geometry &&
    (acceptedRevision !== null || result.geometry.revision === null) &&
    (state.acceptedRevision === null ||
      (acceptedRevision !== null && acceptedRevision >= state.acceptedRevision) ||
      authorityDomainChanged)
  ) {
    state.acceptedRevision = acceptedRevision
    state.acceptedGeometryListeners.forEach(listener => listener())
  }

  if (normalizedAuthorityEpoch !== null) {
    state.authorityEpoch = normalizedAuthorityEpoch
  }

  state.pendingResultStatus = result.status
  if (result.status === 'runtime_failed' || result.status === 'accepted_unverified') {
    writeFailure(state, { kind: 'result', status: result.status })
  } else {
    state.failure = null
  }

  return true
}

function writeFailure(
  state: TerminalGeometryCoordinatorState,
  outcome: TerminalGeometryFailureRecord['outcome'],
  reason?: TerminalGeometryCommitReason,
): void {
  state.failure = {
    reason: state.pendingRequestNote?.reason ?? reason ?? null,
    cols: state.pendingRequestNote?.cols ?? null,
    rows: state.pendingRequestNote?.rows ?? null,
    outcome,
    sinceDomainStartMs: Math.round(performance.now() - state.domainStartedAt),
  }
}

function settleTerminalGeometryCommit(terminal: Terminal, geometryRevision: number): void {
  const state = getTerminalGeometryState(terminal)
  if (state.pendingRevision !== geometryRevision) {
    return
  }

  state.pendingRevision = null
  state.pendingOperationId = null
  notifyGateListeners(state)
}

export function markTerminalGeometryCommitSettled(
  terminal: Terminal,
  geometryRevision: number,
): void {
  if (!isTerminalGeometryCommitCurrent(terminal, geometryRevision)) {
    return
  }

  settleTerminalGeometryCommit(terminal, geometryRevision)
}

/** Remembers what the pending commit asked for, so a failure can say it. */
export function noteTerminalGeometryCommitRequest(
  terminal: Terminal,
  geometryRevision: number,
  request: TerminalGeometryCommitRequestNote,
): void {
  const state = getTerminalGeometryState(terminal)
  if (state.pendingRevision === geometryRevision) {
    state.pendingRequestNote = request
  }
}

export function markTerminalGeometryCommitFailed(
  terminal: Terminal,
  geometryRevision: number,
  details: { reason?: TerminalGeometryCommitReason; error?: unknown } = {},
): void {
  if (!isTerminalGeometryCommitCurrent(terminal, geometryRevision)) {
    return
  }
  const state = getTerminalGeometryState(terminal)
  const { error } = details
  writeFailure(
    state,
    state.pendingResultStatus
      ? { kind: 'result', status: state.pendingResultStatus }
      : error !== undefined
        ? describeGeometryCommitError(error)
        : null,
    details.reason,
  )
  settleTerminalGeometryCommit(terminal, geometryRevision)
}

/** The last failed commit; present exactly while the failure notice is (one value). */
export function getTerminalGeometryFailureRecord(
  terminal: Terminal,
): TerminalGeometryFailureRecord | null {
  return getTerminalGeometryState(terminal).failure
}

export function hasTerminalGeometryCommitFailed(terminal: Terminal): boolean {
  return getTerminalGeometryState(terminal).failure !== null
}

export function canWriteTerminalOutput(terminal: Terminal): boolean {
  return getTerminalGeometryState(terminal).pendingRevision === null
}

export function subscribeTerminalGeometryWriteGate(
  terminal: Terminal,
  listener: GateListener,
): () => void {
  const state = getTerminalGeometryState(terminal)
  state.listeners.add(listener)

  return () => {
    state.listeners.delete(listener)
  }
}

export function subscribeAcceptedTerminalGeometry(
  terminal: Terminal,
  listener: GateListener,
): () => void {
  const state = getTerminalGeometryState(terminal)
  state.acceptedGeometryListeners.add(listener)
  return () => {
    state.acceptedGeometryListeners.delete(listener)
  }
}
