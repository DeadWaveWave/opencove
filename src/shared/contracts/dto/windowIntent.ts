/** What one window reports after it acted on a Worker→window intent. */
export type WindowIntentOutcome = { ok: true } | { ok: false; message: string }

/**
 * What the windows did with one intent, as the Worker saw it within its bounded wait.
 * `notified` counts connected clients the intent reached; `claimed` the windows that could act
 * and took it; `outcomes` the results those windows reported; `completed` is true when every
 * claiming window reported before the wait ended.
 */
export interface WindowIntentReport {
  notified: number
  claimed: number
  outcomes: WindowIntentOutcome[]
  completed: boolean
}

export type WindowIntentClaimResult =
  | { granted: true; nodeId: string; claimId: string }
  | { granted: false }
