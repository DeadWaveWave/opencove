import {
  recordAgentSessionExits,
  type AgentSessionExitRecord,
  type NodeControlAppStateStore,
} from '../../../contexts/workspace/application'

const DEFAULT_PENDING_TTL_MS = 600_000
const DEFAULT_MAX_PENDING = 256

type PendingExit = AgentSessionExitRecord & { expiresAt: number; logged: boolean }

export type AgentExitRecorder = {
  /** A PTY exit seen by this Worker. Never throws and never blocks the PTY runtime. */
  observe: (event: { sessionId: string; exitCode: number; stopped?: boolean }) => void
  /** Retries pending exits whose session a committed state now binds to a node. */
  reconcile: (state: {
    workspaces: readonly { nodes: readonly { sessionId?: string | null }[] }[]
  }) => void
  /** Stops recording: shutdown kills PTYs, and those deaths are not agent outcomes. */
  close: () => void
  /** Resolves once every exit already accepted has been written or kept pending. */
  drain: () => Promise<void>
}

/**
 * The Worker-side owner of an observed session exit (invariant I1): the single writer of an agent's
 * `status` exited/failed, `exitCode` and `endedAt`, and of a terminal's run record (`exitCode` and
 * `endedAt` only), keyed on the exited session id. Exits queue on
 * one promise chain and every drain commits them in one CAS write.
 */
export function createAgentExitRecorder(options: {
  getStore: () => Promise<NodeControlAppStateStore>
  now: () => Date
  log: (line: string) => void
  pendingTtlMs?: number
  maxPending?: number
}): AgentExitRecorder {
  const ttlMs = options.pendingTtlMs ?? DEFAULT_PENDING_TTL_MS
  const maxPending = options.maxPending ?? DEFAULT_MAX_PENDING
  // Insertion-ordered: the oldest entry is the first key.
  const pending = new Map<string, PendingExit>()
  let queue: AgentSessionExitRecord[] = []
  let scheduled = false
  let closed = false
  let chain: Promise<void> = Promise.resolve()

  const dropExpired = (): void => {
    const nowMs = options.now().getTime()
    for (const [sessionId, entry] of pending) {
      if (entry.expiresAt <= nowMs) {
        pending.delete(sessionId)
      }
    }
  }

  const keepPending = (exit: AgentSessionExitRecord, logged: boolean): void => {
    const existing = pending.get(exit.sessionId)
    if (existing) {
      existing.logged = existing.logged || logged
      return
    }
    pending.set(exit.sessionId, {
      ...exit,
      expiresAt: options.now().getTime() + ttlMs,
      logged,
    })
    while (pending.size > maxPending) {
      pending.delete(pending.keys().next().value as string)
    }
  }

  const drainQueue = async (): Promise<void> => {
    scheduled = false
    const batch = queue
    queue = []
    if (batch.length === 0) {
      return
    }
    try {
      const store = await options.getStore()
      const outcomes = await recordAgentSessionExits({ store, exits: batch })
      for (const { sessionId, outcome } of outcomes) {
        if (outcome === 'recorded' || outcome === 'already_terminal') {
          pending.delete(sessionId)
        } else if (!closed) {
          keepPending(batch.find(exit => exit.sessionId === sessionId)!, false)
        }
      }
    } catch (error) {
      // The exit is real; keep it so a later commit can retry. Report once per session.
      const message = error instanceof Error ? error.message : String(error)
      for (const exit of batch) {
        const logged = pending.get(exit.sessionId)?.logged === true
        if (!logged) {
          options.log(
            `[agent-exit] failed to record exit of session ${exit.sessionId}: ${message}\n`,
          )
        }
        if (!closed) {
          keepPending(exit, true)
        }
      }
    }
  }

  const schedule = (): void => {
    if (scheduled) {
      return
    }
    scheduled = true
    chain = chain.then(drainQueue)
  }

  return {
    observe: ({ sessionId, exitCode, stopped }) => {
      if (closed || sessionId === '') {
        return
      }
      queue.push({
        sessionId,
        exitCode,
        endedAt: options.now().toISOString(),
        ...(stopped ? { stopped: true } : {}),
      })
      schedule()
    },
    reconcile: state => {
      if (closed || pending.size === 0) {
        return
      }
      dropExpired()
      const bound = new Set(
        state.workspaces.flatMap(workspace =>
          workspace.nodes.flatMap(node => (node.sessionId ? [node.sessionId] : [])),
        ),
      )
      let requeued = false
      for (const entry of pending.values()) {
        if (bound.has(entry.sessionId) && !queue.some(item => item.sessionId === entry.sessionId)) {
          queue.push({
            sessionId: entry.sessionId,
            exitCode: entry.exitCode,
            endedAt: entry.endedAt,
            ...(entry.stopped ? { stopped: true } : {}),
          })
          requeued = true
        }
      }
      if (requeued) {
        schedule()
      }
    },
    close: () => {
      closed = true
      queue = []
      pending.clear()
    },
    drain: async () => {
      let tail: Promise<void>
      do {
        tail = chain
        // eslint-disable-next-line no-await-in-loop -- Exits accepted while draining extend the chain.
        await tail
      } while (tail !== chain)
    },
  }
}
