import { randomUUID } from 'node:crypto'
import type {
  WindowIntentClaimResult,
  WindowIntentOutcome,
  WindowIntentReport,
} from '../../../shared/contracts/dto/windowIntent'

/** `one`: the first claim wins (agent reload). `every`: each window that can act claims. */
export type WindowIntentClaimMode = 'one' | 'every'

interface PendingIntent {
  nodeId: string
  mode: WindowIntentClaimMode
  notified: number
  declines: number
  claimsOpen: boolean
  outcomes: Map<string, WindowIntentOutcome | null>
  /** Re-evaluates the current phase after a claim, decline or completion. */
  wake: () => void
}

export interface WindowIntentHandle {
  requestId: string
  /** Records how many clients the broadcast reached; 0 ends the request at once. */
  notified: (count: number) => void
  /** Waits for claims, then for the claiming windows' outcomes, each phase bounded. */
  settle: (windows: {
    claimWindowMs: number
    outcomeWindowMs: number
  }) => Promise<WindowIntentReport>
  /** Ends the request now; later claims and completions are ignored. */
  expire: () => void
}

/**
 * Worker-owned acknowledgement for intents a window performs (agent reload, website live view).
 * The Worker opens a request and broadcasts it; windows that can act claim it, windows that
 * cannot decline it, and a claiming window reports its outcome once. A request leaves the map
 * exactly once, so a late or duplicate claim or completion finds nothing and changes nothing.
 */
export class WindowIntentRequests {
  readonly #pending = new Map<string, PendingIntent>()

  public open(nodeId: string, mode: WindowIntentClaimMode): WindowIntentHandle {
    const requestId = randomUUID()
    const pending: PendingIntent = {
      nodeId,
      mode,
      notified: Number.POSITIVE_INFINITY,
      declines: 0,
      claimsOpen: true,
      outcomes: new Map(),
      wake: () => {},
    }
    this.#pending.set(requestId, pending)
    const expire = () => {
      if (this.#pending.delete(requestId)) {
        pending.claimsOpen = false
        pending.wake()
      }
    }
    const report = (): WindowIntentReport => {
      const outcomes = [...pending.outcomes.values()].filter(
        (outcome): outcome is WindowIntentOutcome => outcome !== null,
      )
      return {
        notified: Number.isFinite(pending.notified) ? pending.notified : 0,
        claimed: pending.outcomes.size,
        outcomes,
        completed: outcomes.length === pending.outcomes.size,
      }
    }
    const claimsDone = () =>
      !pending.claimsOpen ||
      (pending.mode === 'one' && pending.outcomes.size > 0) ||
      pending.outcomes.size + pending.declines >= pending.notified
    const outcomesDone = () => [...pending.outcomes.values()].every(outcome => outcome !== null)
    const waitUntil = (done: () => boolean, ms: number) =>
      new Promise<void>(resolve => {
        if (done() || !this.#pending.has(requestId)) {
          resolve()
          return
        }
        const finish = () => {
          clearTimeout(timer)
          pending.wake = () => {}
          resolve()
        }
        const timer = setTimeout(finish, ms)
        pending.wake = () => {
          if (done() || !this.#pending.has(requestId)) {
            finish()
          }
        }
      })
    return {
      requestId,
      expire,
      notified: count => {
        pending.notified = count
        if (count === 0) {
          expire()
        }
        pending.wake()
      },
      settle: async ({ claimWindowMs, outcomeWindowMs }) => {
        await waitUntil(claimsDone, claimWindowMs)
        pending.claimsOpen = false
        if (pending.outcomes.size > 0) {
          await waitUntil(outcomesDone, outcomeWindowMs)
        }
        expire()
        return report()
      },
    }
  }

  public claim(requestId: string): WindowIntentClaimResult {
    const pending = this.#pending.get(requestId)
    if (!pending || !pending.claimsOpen || (pending.mode === 'one' && pending.outcomes.size > 0)) {
      return { granted: false }
    }
    const claimId = randomUUID()
    pending.outcomes.set(claimId, null)
    pending.wake()
    return { granted: true, nodeId: pending.nodeId, claimId }
  }

  public decline(requestId: string): void {
    const pending = this.#pending.get(requestId)
    if (pending?.claimsOpen) {
      pending.declines += 1
      pending.wake()
    }
  }

  /** Records a claiming window's outcome once; returns false when it was ignored. */
  public complete(requestId: string, claimId: string, outcome: WindowIntentOutcome): boolean {
    const pending = this.#pending.get(requestId)
    if (!pending || pending.outcomes.get(claimId) !== null) {
      return false
    }
    pending.outcomes.set(claimId, outcome)
    pending.wake()
    return true
  }
}
