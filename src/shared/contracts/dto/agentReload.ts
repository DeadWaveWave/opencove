import type { WindowIntentClaimResult } from './windowIntent'

/**
 * `accepted` is true only when exactly one connected OpenCove window claimed the request within
 * the claim window; that window then runs the same reload as the header's Reload session button.
 * `false` means no window claimed it and nothing was changed: a late claim is refused.
 * `completed` is true when that window reported the reload's outcome in time; `ok` is that
 * outcome, and `message` says why it failed. `accepted && !completed` means the outcome is unknown.
 */
export interface AgentReloadResult {
  nodeId: string
  projectId: string
  previousSessionId: string | null
  requestId: string
  accepted: boolean
  completed: boolean
  ok: boolean
  message?: string
}

export type AgentReloadClaimResult = WindowIntentClaimResult
