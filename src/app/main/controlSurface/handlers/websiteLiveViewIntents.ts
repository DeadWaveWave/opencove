import { websiteLiveViewAckOperation } from '../../../../shared/contracts/controlSurface/operations/domains/website'
import type { SyncEventPayload } from '../../../../shared/contracts/dto'
import type { WindowIntentReport } from '../../../../shared/contracts/dto/windowIntent'
import type { WebsiteLiveViewIntent } from '../../../../contexts/workspace/application'
import type { ControlSurface } from '../controlSurface'
import { registerOperation } from '../registerOperation'
import { WindowIntentRequests } from '../windowIntentRequests'

/** How long connected windows have to say whether they hold a live page for the node. */
const ANSWER_WINDOW_MS = 1_500
/** How long a window that holds one has to report that it acted. */
const OUTCOME_WINDOW_MS = 2_000

/**
 * Website live-view intents with an acknowledgement: every connected window answers
 * website.liveView.ack, and the result counts the windows that hold a live page and acted.
 */
export function registerWebsiteLiveViewIntents(
  controlSurface: ControlSurface,
  deps: {
    publishSyncEvent?: (payload: SyncEventPayload) => number
    answerWindowMs?: number
  },
): { dispatch: (intent: WebsiteLiveViewIntent) => Promise<WindowIntentReport> } {
  const requests = new WindowIntentRequests()
  registerOperation(controlSurface, websiteLiveViewAckOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (_ctx, input) => {
      if (!input.applied) {
        requests.decline(input.requestId)
        return { recorded: true }
      }
      const claim = requests.claim(input.requestId)
      if (!claim.granted) {
        return { recorded: false }
      }
      return {
        recorded: requests.complete(
          input.requestId,
          claim.claimId,
          input.error === undefined ? { ok: true } : { ok: false, message: input.error },
        ),
      }
    },
  })
  return {
    dispatch: async intent => {
      const request = requests.open(intent.nodeId, 'every')
      request.notified(
        deps.publishSyncEvent?.({
          type: 'website.liveView',
          requestId: request.requestId,
          ...intent,
        }) ?? 0,
      )
      return await request.settle({
        claimWindowMs: deps.answerWindowMs ?? ANSWER_WINDOW_MS,
        outcomeWindowMs: OUTCOME_WINDOW_MS,
      })
    },
  }
}
