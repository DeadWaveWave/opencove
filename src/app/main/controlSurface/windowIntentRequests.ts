import { randomUUID } from 'node:crypto'
import type {
  WindowIntentClaimResult,
  WindowIntentOutcome,
  WindowIntentReport,
} from '../../../shared/contracts/dto/windowIntent'
import { createAppError } from '../../../shared/errors/appError'

/** `one`: the first claim wins (agent reload). `every`: each window that can act claims. */
export type WindowIntentClaimMode = 'one' | 'every'

/**
 * At most this many requests wait for windows at once. Each holds a caller's HTTP request open
 * for a few seconds; a burst beyond this is refused (retryable) instead of queued.
 */
const MAX_PENDING_WINDOW_INTENTS = 32
/** One caller (a session grant's agent) may hold at most this many of them. */
const MAX_PENDING_WINDOW_INTENTS_PER_CALLER = 4

interface PendingIntent {
  nodeId: string
  /** Who asked, when the caller is limited on its own (see `open`). */
  caller: string | undefined
  mode: WindowIntentClaimMode
  notified: number
  declines: number
  claimsOpen: boolean
  outcomes: Map<string, WindowIntentOutcome | null>
  /** Claim id per claimant, so one client's repeated claim is the same claim. */
  claimants: Map<string, string>
  /** Resolves once with the final report, for callers that joined this request. */
  done: Promise<WindowIntentReport>
  /** Re-evaluates the current phase after a claim, decline or completion. */
  wake: () => void
}

export interface WindowIntentHandle {
  requestId: string
  /**
   * True when this caller joined a request already pending for the node (`one` mode): the
   * windows were already asked, so the caller must not broadcast again; settle() resolves with
   * the pending request's report.
   */
  joined: boolean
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
 * The Worker opens a request and broadcasts it; windows that can act claim it on receipt,
 * windows that cannot decline it, and a claiming window reports its outcome once after acting.
 * A request leaves the map exactly once, so a late or duplicate claim or completion finds
 * nothing and changes nothing. In `one` mode a node has at most one pending request: a second
 * caller joins it instead of making the window act twice.
 */
export class WindowIntentRequests {
  readonly #pending = new Map<string, PendingIntent>()

  /**
   * `caller` names who asked (a session grant's agent): such a caller holds at most
   * MAX_PENDING_WINDOW_INTENTS_PER_CALLER requests, so it cannot take every slot. Other callers
   * pass none and share only the global cap. Joining a pending request takes no slot.
   */
  public open(nodeId: string, mode: WindowIntentClaimMode, caller?: string): WindowIntentHandle {
    if (mode === 'one') {
      for (const [requestId, pending] of this.#pending) {
        if (pending.mode === 'one' && pending.nodeId === nodeId) {
          return {
            requestId,
            joined: true,
            notified: () => {},
            settle: () => pending.done,
            expire: () => {},
          }
        }
      }
    }
    if (
      caller !== undefined &&
      [...this.#pending.values()].filter(pending => pending.caller === caller).length >=
        MAX_PENDING_WINDOW_INTENTS_PER_CALLER
    ) {
      throw createAppError('common.unavailable', {
        debugMessage: `You already have ${MAX_PENDING_WINDOW_INTENTS_PER_CALLER} requests waiting for OpenCove windows to answer; each finishes within its wait. Nothing was changed. Try again when one has finished.`,
        details: { reason: 'window_requests_per_caller_full', retryable: true },
      })
    }
    if (this.#pending.size >= MAX_PENDING_WINDOW_INTENTS) {
      throw createAppError('common.unavailable', {
        debugMessage:
          'Too many requests are waiting for OpenCove windows to answer. Nothing was changed. Try again in a few seconds.',
        details: { reason: 'window_requests_full', retryable: true },
      })
    }
    const requestId = randomUUID()
    let resolveDone!: (report: WindowIntentReport) => void
    const pending: PendingIntent = {
      nodeId,
      caller,
      mode,
      notified: Number.POSITIVE_INFINITY,
      declines: 0,
      claimsOpen: true,
      outcomes: new Map(),
      claimants: new Map(),
      done: new Promise(resolve => {
        resolveDone = resolve
      }),
      wake: () => {},
    }
    this.#pending.set(requestId, pending)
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
    const expire = () => {
      if (this.#pending.delete(requestId)) {
        pending.claimsOpen = false
        pending.wake()
        resolveDone(report())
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
      joined: false,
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
        const final = report()
        expire()
        return final
      },
    }
  }

  /**
   * Grants a claim while claims are open. `claimant` identifies the answering client: the same
   * claimant claiming again gets its first claim back and never counts twice.
   */
  public claim(requestId: string, claimant?: string): WindowIntentClaimResult {
    const pending = this.#pending.get(requestId)
    const existing = claimant === undefined ? undefined : pending?.claimants.get(claimant)
    if (pending && existing !== undefined) {
      return { granted: true, nodeId: pending.nodeId, claimId: existing }
    }
    if (!pending || !pending.claimsOpen || (pending.mode === 'one' && pending.outcomes.size > 0)) {
      return { granted: false }
    }
    const claimId = randomUUID()
    pending.outcomes.set(claimId, null)
    if (claimant !== undefined) {
      pending.claimants.set(claimant, claimId)
    }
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
