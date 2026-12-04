import { isLiveSessionId } from '../../../shared/contracts/nodeKindDescriptors'
import {
  recordTerminalGeometries,
  type NodeControlAppStateStore,
  type TerminalGeometryRecord,
} from '../../../contexts/workspace/application'

const DEFAULT_TRAILING_MS = 400
const DEFAULT_MAX_WAIT_MS = 1_000
const DEFAULT_PENDING_TTL_MS = 600_000
const DEFAULT_MAX_PENDING = 256
const DEFAULT_MAX_FAILED_DRAINS = 5

type Size = { cols: number; rows: number }
type Retained = Size & { expiresAt: number }

export type TerminalGeometryRecorder = {
  /** A geometry this Worker committed. Never throws and never blocks the PTY runtime. */
  observe: (event: { sessionId: string; cols: number; rows: number }) => void
  /** Retries retained geometries whose session a committed state now binds to a node. */
  reconcile: (state: {
    workspaces: readonly { nodes: readonly { sessionId?: string | null }[] }[]
  }) => void
  /** The session ended: a retained value of an unbound session is dropped, a dirty one still lands. */
  onExit: (sessionId: string) => void
  /** Writes every dirty geometry now and resolves once the writes are done. */
  flush: () => Promise<void>
  /** Stops recording and drops what is retained. Call after `flush` at shutdown. */
  close: () => void
}

/**
 * The Worker-side owner of a live session's durable `terminalGeometry` (invariant I1 of #913).
 * The latest committed value of each session waits for a quiet `trailingMs`, but never longer than
 * `maxWaitMs` from the first dirty entry; then one serial CAS write records every dirty session.
 * A session no node is bound to yet, or whose write failed, is retained until a committed state
 * binds it (`reconcile`) or its TTL ends. A bound entry whose write failed or ran out of conflict
 * retries is rescheduled on the same timer, up to `maxFailedDrains` in a row, then waits for the
 * next committed state. `flush` gives every retained and failed entry one more try. An entry whose
 * session exited and whose write then failed is dropped, not retried.
 */
export function createTerminalGeometryRecorder(options: {
  getStore: () => Promise<NodeControlAppStateStore>
  now: () => Date
  log: (line: string) => void
  trailingMs?: number
  maxWaitMs?: number
  pendingTtlMs?: number
  maxPending?: number
  maxFailedDrains?: number
}): TerminalGeometryRecorder {
  const trailingMs = options.trailingMs ?? DEFAULT_TRAILING_MS
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS
  const ttlMs = options.pendingTtlMs ?? DEFAULT_PENDING_TTL_MS
  const maxPending = options.maxPending ?? DEFAULT_MAX_PENDING
  const maxFailedDrains = options.maxFailedDrains ?? DEFAULT_MAX_FAILED_DRAINS
  let dirty = new Map<string, Size>()
  const retained = new Map<string, Retained>()
  const exited = new Set<string>()
  const failedDrains = new Map<string, number>()
  let inFlight = new Set<string>()
  const loggedFailures = new Set<string>()
  let firstDirtyAt = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let closed = false
  let chain: Promise<void> = Promise.resolve()

  const nowMs = (): number => options.now().getTime()

  const retain = (sessionId: string, size: Size): void => {
    retained.delete(sessionId)
    retained.set(sessionId, { ...size, expiresAt: nowMs() + ttlMs })
    while (retained.size > maxPending) {
      retained.delete(retained.keys().next().value as string)
    }
  }

  // A bound entry whose write failed stays dirty and retries on the trailing timer, up to
  // `maxFailedDrains` in a row; after that it waits for the next committed state (`reconcile`).
  const requeueFailed = (sessionId: string, size: Size): void => {
    if (dirty.has(sessionId) || exited.delete(sessionId)) {
      return
    }
    const failed = (failedDrains.get(sessionId) ?? 0) + 1
    if (failed > maxFailedDrains) {
      failedDrains.delete(sessionId)
      retain(sessionId, size)
      return
    }
    failedDrains.set(sessionId, failed)
    if (dirty.size === 0) {
      firstDirtyAt = nowMs()
    }
    dirty.set(sessionId, size)
  }

  const writeDirty = async (): Promise<void> => {
    const batch = dirty
    dirty = new Map()
    if (batch.size === 0 || closed) {
      return
    }
    inFlight = new Set(batch.keys())
    const records: TerminalGeometryRecord[] = [...batch].map(([sessionId, size]) => ({
      sessionId,
      ...size,
    }))
    try {
      const store = await options.getStore()
      const outcomes = await recordTerminalGeometries({ store, records })
      for (const { sessionId, outcome } of outcomes) {
        const size = batch.get(sessionId)!
        if (outcome === 'conflict_exhausted') {
          requeueFailed(sessionId, size)
          continue
        }
        failedDrains.delete(sessionId)
        loggedFailures.delete(sessionId)
        const gone = exited.delete(sessionId)
        if (outcome === 'no_bound_node' && !gone && !dirty.has(sessionId)) {
          retain(sessionId, size)
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      for (const [sessionId, size] of batch) {
        if (!loggedFailures.has(sessionId)) {
          loggedFailures.add(sessionId)
          options.log(
            `[terminal-geometry] failed to record geometry of session ${sessionId}: ${message}\n`,
          )
        }
        requeueFailed(sessionId, size)
      }
    } finally {
      inFlight = new Set()
      arm()
    }
  }

  const enqueueWrite = (beforeWrite?: () => void): Promise<void> => {
    chain = chain.then(() => {
      beforeWrite?.()
      return writeDirty()
    })
    return chain
  }

  const arm = (): void => {
    if (closed || dirty.size === 0) {
      return
    }
    if (timer) {
      clearTimeout(timer)
    }
    const waited = nowMs() - firstDirtyAt
    const delay = Math.max(0, Math.min(trailingMs, maxWaitMs - waited))
    timer = setTimeout(() => {
      timer = null
      void enqueueWrite()
    }, delay)
    timer.unref?.()
  }

  const markDirty = (sessionId: string, size: Size): void => {
    if (dirty.size === 0) {
      firstDirtyAt = nowMs()
    }
    dirty.set(sessionId, size)
    retained.delete(sessionId)
    arm()
  }

  return {
    observe: ({ sessionId, cols, rows }) => {
      if (closed || !isLiveSessionId(sessionId) || !(cols > 0) || !(rows > 0)) {
        return
      }
      exited.delete(sessionId)
      failedDrains.delete(sessionId)
      markDirty(sessionId, { cols, rows })
    },
    reconcile: state => {
      if (closed || retained.size === 0) {
        return
      }
      const now = nowMs()
      for (const [sessionId, entry] of retained) {
        if (entry.expiresAt <= now) {
          retained.delete(sessionId)
        }
      }
      const bound = new Set(
        state.workspaces.flatMap(workspace =>
          workspace.nodes.flatMap(node => (node.sessionId ? [node.sessionId] : [])),
        ),
      )
      for (const [sessionId, entry] of [...retained]) {
        if (bound.has(sessionId) && !dirty.has(sessionId)) {
          markDirty(sessionId, { cols: entry.cols, rows: entry.rows })
        }
      }
    },
    onExit: sessionId => {
      if (closed) {
        return
      }
      retained.delete(sessionId)
      if (dirty.has(sessionId) || inFlight.has(sessionId)) {
        exited.add(sessionId)
      }
    },
    flush: async () => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      // At shutdown every retained or failed bound entry gets one more try; an unbound one stays unwritten.
      await enqueueWrite(() => {
        for (const [sessionId, entry] of retained) {
          if (!dirty.has(sessionId)) {
            dirty.set(sessionId, { cols: entry.cols, rows: entry.rows })
          }
        }
        retained.clear()
      })
    },
    close: () => {
      closed = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      dirty = new Map()
      retained.clear()
      exited.clear()
      failedDrains.clear()
    },
  }
}
