import { canonicalizePersistedAppState } from '@shared/sync/canonicalizePersistedAppState'
import { ensurePersistedWorkspace } from './ensure'
import { canonicalContent } from '@shared/sync/mergeValue'
import { normalizePersistedAppStateForMerge } from '@shared/sync/normalizePersistedAppStateForMerge'
import { mergePersistedAppStates } from '@shared/sync/mergePersistedAppStates'
import { mergeAgentSettings } from '@contexts/settings/domain'
import { normalizeAgentSettings } from '@contexts/settings/domain/agentSettings'
import type { PersistedAppState } from '../../types'
import {
  requestCanonicalRefresh,
  resetCanonicalRefresh,
  getCanonicalRefreshDemand,
} from './canonicalRefresh'
import { retryDelayMs, type PublicationRetryState } from './publicationRetry'

export interface PendingPublication {
  publicationId: number
  scopeGeneration: number
  candidateRaw: string
  ancestorRaw: string | null
  minimumRevision: number | null
  kind: 'committed-refresh' | 'rejected-rebase' | 'uncertain-refresh'
  /** A transport failure cannot establish whether the mutation committed. */
  unknownOutcome?: boolean
  draftRaw?: string
  presentationRaw?: string
  blockedReason?: 'conflict'
  submittedRaw?: string
  /**
   * A rejected-rebase pending that still owns an unconfirmed local delta. The pending is rebased onto
   * every accepted snapshot until a save succeeds, so a failed save never stops the client reading.
   */
  retry?: PublicationRetryState
}
const pendingListeners = new Set<(value: PendingPublication | null) => void>()
/** The write scheduler follows the pending: it arms a backoff timer only while one is owed. */
export function subscribePendingPublication(
  listener: (value: PendingPublication | null) => void,
): () => void {
  pendingListeners.add(listener)
  return () => {
    pendingListeners.delete(listener)
  }
}
const settledListeners = new Set<() => void>()
/** The banner owner learns that a retry was settled without a write, so it can clear its notice. */
export function subscribeRetrySettled(listener: () => void): () => void {
  settledListeners.add(listener)
  return () => {
    settledListeners.delete(listener)
  }
}
function setPending(next: PendingPublication | null): void {
  pending = next
  for (const listener of pendingListeners) {
    listener(pending)
  }
}
let connectionError: import('@shared/contracts/dto').AppErrorDescriptor | null = null
export function setPublicationConnectionError(error: typeof connectionError): void {
  connectionError = error
}
export function getPublicationConnectionError() {
  persistenceScope()
  return connectionError
}
let scope: unknown
let scopeGeneration = 0
let publicationId = 0
let submissions = 0
let refreshAfterSubmission = false
let accepted: { raw: string; revision: number | null; state: PersistedAppState } | null = null
let pending: PendingPublication | null = null
const retired = new Set<string>()
export function persistenceScope(): number {
  const current =
    typeof window === 'undefined' ? null : (window.opencoveApi?.persistence ?? window.localStorage)
  if (current !== scope) {
    scope = current
    scopeGeneration++
    submissions = 0
    refreshAfterSubmission = false
    accepted = null
    connectionError = null
    setPending(null)
    retired.clear()
    resetCanonicalRefresh()
  }
  return scopeGeneration
}
/** A read must not infer intent while its submission still has no outcome. */
export function beginPublicationSubmission(): () => void {
  const generation = persistenceScope()
  submissions++
  return () => {
    if (generation !== persistenceScope()) {
      return
    }
    submissions--
    if (submissions === 0 && refreshAfterSubmission) {
      refreshAfterSubmission = false
      requestCanonicalRefresh({ reason: 'merged' })
    }
  }
}
export function deferRefreshForSubmission(): boolean {
  persistenceScope()
  if (!submissions) {
    return false
  }
  refreshAfterSubmission = true
  return true
}
export function content(state: PersistedAppState): string {
  return canonicalContent(canonicalizePersistedAppState(state, normalizeAgentSettings) ?? state)!
}
export function getSyncedPersistedState(): PersistedAppState | null {
  persistenceScope()
  return accepted?.state ?? null
}
export function getAcceptedRevision(): number | null {
  persistenceScope()
  return accepted?.revision ?? null
}
export function getPendingPublication(): PendingPublication | null {
  persistenceScope()
  return pending
}
export function isRetiredManagedNode(nodeId: string): boolean {
  persistenceScope()
  return retired.has(nodeId)
}
export function rememberRetiredManagedNode(nodeId: string): void {
  persistenceScope()
  retired.add(nodeId)
}
export function canAcceptCanonicalRevision(revision: number | null): boolean {
  persistenceScope()
  const floor = Math.max(
    accepted?.revision ?? 0,
    pending?.minimumRevision ?? 0,
    getCanonicalRefreshDemand()?.minimumRevision ?? 0,
  )
  return revision === null ? floor === 0 : revision >= floor
}
export function canAcceptCanonicalState(
  state: PersistedAppState,
  revision: number | null,
): boolean {
  if (!canAcceptCanonicalRevision(revision)) {
    return false
  }
  if (revision !== null && revision === accepted?.revision && content(state) !== accepted.raw) {
    requestCanonicalRefresh({ reason: 'uncertain', minimumRevision: revision })
    return false
  }
  return true
}
export function acceptPublicationBase(state: PersistedAppState, revision: number | null): boolean {
  if (!canAcceptCanonicalRevision(revision)) {
    return false
  }
  const raw = content(state)
  if (
    accepted?.revision !== null &&
    revision !== null &&
    accepted?.revision === revision &&
    accepted.raw !== raw
  ) {
    requestCanonicalRefresh({ reason: 'uncertain', minimumRevision: revision })
    return false
  }
  // The comparison image ignores unordered rows; consumers still receive the accepted node order.
  accepted = {
    raw,
    revision,
    state: canonicalizePersistedAppState(state, normalizeAgentSettings, {
      preserveNodeOrder: true,
    }) as PersistedAppState,
  }
  // An unknown transport outcome remains an unconfirmed draft, never automatic replay.
  if (!isPublicationBlocked(pending) && (pending?.minimumRevision ?? 0) <= (revision ?? 0)) {
    // A retry pending still owns an unsaved delta: the store was rebased onto this snapshot, so
    // the snapshot becomes its ancestor instead of the pending being dropped.
    setPending(pending?.retry ? { ...pending, ancestorRaw: raw } : null)
  }
  return true
}
/** The unsaved delta is gone (a remote commit already contains it): nothing is owed any more. */
export function settleRetryPublication(): void {
  persistenceScope()
  if (pending?.retry) {
    setPending(null)
    for (const listener of settledListeners) {
      listener()
    }
  }
}
export function recordPendingPublication(
  input: Omit<PendingPublication, 'publicationId' | 'scopeGeneration'>,
  generation: number,
): void {
  if (persistenceScope() !== generation) {
    return
  }
  if (
    input.minimumRevision !== null &&
    accepted?.revision !== null &&
    accepted &&
    accepted.revision! >= input.minimumRevision
  ) {
    // The commit is already covered by the accepted base; a retry it satisfied is done.
    if (pending?.retry) {
      setPending(null)
    }
    return
  }
  setPending({ ...input, publicationId: ++publicationId, scopeGeneration })
  requestCanonicalRefresh({
    reason: input.retry
      ? 'retry'
      : input.kind === 'rejected-rebase'
        ? 'identity-conflict'
        : input.kind === 'uncertain-refresh'
          ? 'uncertain'
          : 'corrected',
    ...(input.minimumRevision !== null ? { minimumRevision: input.minimumRevision } : {}),
  })
}
/** A lost race is retried quietly; it is worth a banner only once the backoff reached its cap. */
export function isConflictRetryAtCap(): boolean {
  const retry = getPendingPublication()?.retry
  return retry?.status === 'backoff' && retry.atCap
}
/** Keep a committed or corrected pending, and its revision floor, while a later save is retried. */
export function attachPendingRetry(retry: PublicationRetryState, generation: number): void {
  if (persistenceScope() !== generation || !pending) {
    return
  }
  setPending({ ...pending, retry })
  requestCanonicalRefresh({
    reason: 'retry',
    ...(pending.minimumRevision !== null ? { minimumRevision: pending.minimumRevision } : {}),
  })
}
/** Remove live references only; historical archives intentionally remain untouched. */
export function filterRetiredManagedNodes(state: PersistedAppState): PersistedAppState {
  if (!retired.size) {
    return state
  }
  return {
    ...state,
    workspaces: state.workspaces.map(workspace => ({
      ...workspace,
      nodes: workspace.nodes
        .filter(node => !retired.has(node.id))
        .map(node => ({
          ...node,
          ...(node.task &&
          'linkedAgentNodeId' in node.task &&
          typeof node.task.linkedAgentNodeId === 'string' &&
          retired.has(node.task.linkedAgentNodeId)
            ? { task: { ...node.task, linkedAgentNodeId: null } }
            : {}),
        })),
      spaces: workspace.spaces.map(space => ({
        ...space,
        nodeIds: space.nodeIds.filter(id => !retired.has(id)),
      })),
    })),
  }
}
export function reconcileCanonicalPublication(
  canonical: PersistedAppState,
  current: PersistedAppState,
): PersistedAppState {
  persistenceScope()
  if (isPublicationBlocked(pending)) {
    retainBlockedPublicationDraft(current)
    return filterRetiredManagedNodes(canonical)
  }
  return rebasePublication(canonical, current, pending?.ancestorRaw ?? accepted?.raw ?? null)
}
export function isPublicationBlocked(
  value: PendingPublication | null = getPendingPublication(),
): boolean {
  return (
    connectionError !== null ||
    value?.unknownOutcome === true ||
    value?.blockedReason === 'conflict'
  )
}
/**
 * Milliseconds until the pending publication is due again, or null when no time is owed. A blocked
 * one has no due time: what ends the block, a refresh, schedules it.
 */
export function owedRetryDelayMs(
  value: PendingPublication | null = getPendingPublication(),
): number | null {
  return isPublicationBlocked(value) ? null : retryDelayMs(value?.retry)
}
export function retainBlockedPublicationDraft(state: PersistedAppState): void {
  if (!isPublicationBlocked(pending) || !pending) {
    return
  }
  const raw = content(state)
  if (raw === pending.presentationRaw) {
    return
  }
  pending.draftRaw = pending.presentationRaw
    ? content(
        rebasePublication(
          JSON.parse(pending.draftRaw ?? pending.candidateRaw),
          state,
          pending.presentationRaw,
        ),
      )
    : raw
}
export function recordPublicationPresentation(state: PersistedAppState): void {
  if (isPublicationBlocked(pending) && pending) {
    pending.presentationRaw = content(state)
  }
}
export function retainPublicationDraft(state: PersistedAppState, ancestorRaw: string | null): void {
  recordPendingPublication(
    {
      candidateRaw: content(state),
      draftRaw: content(state),
      ancestorRaw,
      minimumRevision: null,
      kind: 'rejected-rebase',
      blockedReason: 'conflict',
    },
    persistenceScope(),
  )
}
export function rebasePublication(
  canonical: PersistedAppState,
  current: PersistedAppState,
  ancestorRaw: string | null,
): PersistedAppState {
  if (!ancestorRaw) {
    return filterRetiredManagedNodes(canonical)
  }
  const latest = normalizePersistedAppStateForMerge(canonical, normalizeAgentSettings)
  const local = normalizePersistedAppStateForMerge(current, normalizeAgentSettings)
  const ancestor = normalizePersistedAppStateForMerge(
    JSON.parse(ancestorRaw),
    normalizeAgentSettings,
  )
  if (!latest || !local || !ancestor) {
    throw new Error('Cannot reconcile the saved workspace.')
  }
  const rebased = mergePersistedAppStates(latest, local, ancestor, mergeAgentSettings)
  return filterRetiredManagedNodes({
    ...rebased,
    workspaces: rebased.workspaces
      .map(workspace => ensurePersistedWorkspace(workspace)!)
      .filter(Boolean),
  })
}
