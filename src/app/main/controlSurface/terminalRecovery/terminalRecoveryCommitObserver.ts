import {
  isLiveSessionId,
  nodeKindHasWorkerScrollback,
} from '../../../../shared/contracts/nodeKindDescriptors'
import type { NormalizedPersistedAppState } from '../../../../platform/persistence/sqlite/normalize'
import type { TerminalRecoveryBindingCandidateResolution } from './controlSurfaceTerminalRecoveryRuntime'

type TerminalRecoveryBindingCandidate =
  TerminalRecoveryBindingCandidateResolution['candidates'][number]

export type ObservedTerminalNode = {
  nodeId: string
  sessionId: string
  endpointId: string
  exited: boolean
}

export interface TerminalRecoveryCommitObserver {
  /** Synchronous and never throws: schedules one serialized reconciliation, latest state wins. */
  observe: (state: NormalizedPersistedAppState) => void
  /** Resolves when every reconciliation scheduled so far has finished. */
  settled: () => Promise<void>
  /** Accepts no new state and retries nothing. A reconciliation already scheduled still runs. */
  freeze: () => void
  /** A restore owns `nodeId` until it ends; commits neither bind nor retire it meanwhile. */
  beginRestore: (nodeId: string, sessionId: string) => void
  /** `restored`: the binding stays until a commit names the session or removes the node. */
  endRestore: (nodeId: string, outcome: 'restored' | 'aborted') => void
  dispose: () => void
}

type Hold = { sessionId: string; phase: 'restoring' | 'restored' }

const RETRY_INITIAL_MS = 1_000
const RETRY_MAX_MS = 30_000

/**
 * Drives terminal recovery reconciliation from every committed state, whichever writer committed it
 * (#919): a plain terminal bound to a session the Worker holds gets its record, so a renderer
 * never has to upload that scrollback.
 */
export function createTerminalRecoveryCommitObserver(deps: {
  isAvailable: () => Promise<boolean>
  hasSession: (sessionId: string) => boolean
  isSessionActive: (sessionId: string) => boolean
  resolve: (nodes: ObservedTerminalNode[]) => Promise<TerminalRecoveryBindingCandidateResolution>
  reconcile: (
    candidates: TerminalRecoveryBindingCandidate[],
    options: { preserveNodeIds: string[] },
  ) => Promise<unknown>
  log?: (line: string) => void
  retryInitialMs?: number
  retryMaxMs?: number
}): TerminalRecoveryCommitObserver {
  const holds = new Map<string, Hold>()
  let latest: NormalizedPersistedAppState | null = null
  let queued = false
  let tail: Promise<void> = Promise.resolve()
  let lastFingerprint: string | null = null
  // False until a reconciliation or a restore could have bound something.
  let mayHaveBindings = false
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let retryDelayMs = deps.retryInitialMs ?? RETRY_INITIAL_MS
  let frozen = false
  let closed = false

  const cancelRetry = (): void => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
  }
  const scheduleRetry = (): void => {
    if (frozen || retryTimer !== null) {
      return
    }
    retryTimer = setTimeout(() => {
      retryTimer = null
      schedule()
    }, retryDelayMs)
    retryTimer.unref?.()
    retryDelayMs = Math.min(retryDelayMs * 2, deps.retryMaxMs ?? RETRY_MAX_MS)
  }
  const schedule = (): void => {
    if (frozen || queued) {
      return
    }
    queued = true
    tail = tail.then(run)
  }

  const run = async (): Promise<void> => {
    queued = false
    const state = latest
    if (closed || !state) {
      return
    }
    try {
      if (!(await deps.isAvailable())) {
        return
      }
      const named = collectNamedTerminals(state)
      const candidates: ObservedTerminalNode[] = []
      const preserved = new Set<string>()
      for (const [nodeId, hold] of [...holds]) {
        const stillNamed = named.get(nodeId)
        const nodeInState = stillNamed !== undefined || stateHasNode(state, nodeId)
        if (hold.phase === 'restoring') {
          preserved.add(nodeId)
        } else if (stillNamed !== undefined || !nodeInState) {
          // The state names this session or another one (the node moved on), or drops the node.
          holds.delete(nodeId)
        } else if (!deps.hasSession(hold.sessionId)) {
          holds.delete(nodeId)
        } else {
          preserved.add(nodeId)
        }
      }
      for (const [nodeId, node] of named) {
        if (preserved.has(nodeId) || !deps.hasSession(node.sessionId)) {
          continue
        }
        candidates.push({ ...node, exited: !deps.isSessionActive(node.sessionId) })
      }
      const fingerprint = [
        ...candidates.map(
          node =>
            `${node.nodeId}|${node.sessionId}|${node.exited ? 'exited' : 'running'}|${node.endpointId}`,
        ),
        ...[...holds].map(([nodeId, hold]) => `hold|${nodeId}|${hold.sessionId}|${hold.phase}`),
      ]
        .sort()
        .join('\n')
      if (fingerprint === lastFingerprint) {
        return
      }
      if (!mayHaveBindings && fingerprint === '') {
        // Nothing was ever bound here, so a reconciliation would have nothing to retire.
        return
      }
      mayHaveBindings = true
      const holdsSeen = new Set(holds.keys())
      const resolution = await deps.resolve(candidates)
      // A restore may have begun while routes were resolving: it owns its node from then on.
      const lateHolds = [...holds.keys()].filter(id => !holdsSeen.has(id))
      const exitedNodeIds = new Set(candidates.filter(node => node.exited).map(node => node.nodeId))
      await deps.reconcile(
        resolution.candidates.filter(candidate => !lateHolds.includes(candidate.nodeId)),
        { preserveNodeIds: [...resolution.unavailableNodeIds, ...preserved, ...lateHolds] },
      )
      // An exited session is not retried: its output is already final, and a commit retries it.
      const unresolvedRunning = resolution.unavailableNodeIds.some(id => !exitedNodeIds.has(id))
      if (unresolvedRunning) {
        scheduleRetry()
        return
      }
      lastFingerprint = fingerprint
      retryDelayMs = deps.retryInitialMs ?? RETRY_INITIAL_MS
    } catch (error) {
      deps.log?.(
        `[opencove] terminal recovery reconciliation failed: ${error instanceof Error ? error.message : String(error)}\n`,
      )
      scheduleRetry()
    }
  }

  return {
    observe: state => {
      if (frozen) {
        return
      }
      latest = state
      cancelRetry()
      schedule()
    },
    settled: async () => {
      let observed: Promise<void>
      do {
        observed = tail
        await observed
      } while (observed !== tail)
    },
    freeze: () => {
      frozen = true
      cancelRetry()
    },
    beginRestore: (nodeId, sessionId) => {
      mayHaveBindings = true
      holds.set(nodeId, { sessionId, phase: 'restoring' })
    },
    endRestore: (nodeId, outcome) => {
      const hold = holds.get(nodeId)
      if (!hold) {
        return
      }
      if (outcome === 'aborted') {
        holds.delete(nodeId)
      } else {
        holds.set(nodeId, { ...hold, phase: 'restored' })
      }
      schedule()
    },
    dispose: () => {
      frozen = true
      closed = true
      cancelRetry()
      holds.clear()
    },
  }
}

type NamedTerminal = { nodeId: string; sessionId: string; endpointId: string }

function collectNamedTerminals(state: NormalizedPersistedAppState): Map<string, NamedTerminal> {
  const named = new Map<string, NamedTerminal>()
  for (const workspace of state.workspaces) {
    for (const node of workspace.nodes) {
      if (!nodeKindHasWorkerScrollback(node.kind) || !isLiveSessionId(node.sessionId)) {
        continue
      }
      named.set(node.id, {
        nodeId: node.id,
        sessionId: node.sessionId,
        endpointId: node.workerBinding?.endpointId ?? '',
      })
    }
  }
  return named
}

function stateHasNode(state: NormalizedPersistedAppState, nodeId: string): boolean {
  return state.workspaces.some(workspace => workspace.nodes.some(node => node.id === nodeId))
}
