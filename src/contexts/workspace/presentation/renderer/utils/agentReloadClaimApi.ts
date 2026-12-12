import type { AgentReloadClaimResult } from '@shared/contracts/dto/agentReload'
import { handleAgentReloadRequest } from './agentReloadRequests'

/**
 * Answers a Worker's agent.reload_requested broadcast. The window that runs the reload reports
 * its outcome to the Worker; a message that cannot be sent leaves the request to the Worker's
 * bounded waits, which then report that no window claimed it or that the outcome is unknown.
 */
export function claimAgentReloadRequest(
  request: { requestId: string; projectId: string; nodeId: string; revision: number },
  appliedRevision: () => number,
): void {
  const invoke = window.opencoveApi?.controlSurface?.invoke
  if (typeof invoke !== 'function') {
    return
  }
  void handleAgentReloadRequest(request, {
    appliedRevision,
    claim: requestId =>
      invoke<AgentReloadClaimResult>({
        kind: 'command',
        id: 'agent.reload.claim',
        payload: { requestId },
      }),
    decline: async requestId => {
      await invoke({
        kind: 'command',
        id: 'agent.reload.claim',
        payload: { requestId, decline: true },
      })
    },
    complete: async (requestId, claimId, outcome) => {
      await invoke({
        kind: 'command',
        id: 'agent.reload.complete',
        payload: {
          requestId,
          claimId,
          ok: outcome.ok,
          ...(outcome.ok ? {} : { message: outcome.message.slice(0, 2000) }),
        },
      })
    },
  }).catch(() => undefined)
}
