import { createHash } from 'node:crypto'
import { websiteLiveViewAckOperation } from '../../../../shared/contracts/controlSurface/operations/domains/website'
import type { SyncEventPayload } from '../../../../shared/contracts/dto'
import type { WindowIntentReport } from '../../../../shared/contracts/dto/windowIntent'
import type { WebsiteLiveViewIntent } from '../../../../contexts/workspace/application'
import type { ControlSurface } from '../controlSurface'
import { registerOperation } from '../registerOperation'
import type { ControlSurfaceContext } from '../types'
import { WindowIntentRequests } from '../windowIntentRequests'

/** How long connected windows have to say whether they hold a live page for the node. */
const ANSWER_WINDOW_MS = 1_500
/** How long a window that claimed has to report that it acted. */
const OUTCOME_WINDOW_MS = 2_000

/**
 * Who answers: one claim per answering client. A web UI client is its web session (the cookie,
 * hashed; never a client-chosen value). Desktop windows reach the Worker through one Main
 * process with the owner's bearer token, so the window's own id tells them apart.
 */
function claimantKey(ctx: ControlSurfaceContext, clientId: string | undefined): string {
  const auth = ctx.requestAuth
  if (auth?.kind === 'cookie') {
    const cookie = auth.webSessionCookie ?? String(auth.webSessionGeneration)
    return `web:${createHash('sha256').update(cookie).digest('hex')}`
  }
  return `${auth?.kind ?? 'local'}:${clientId ?? ''}`
}

/**
 * Website live-view intents with an acknowledgement. A window that holds a live page claims the
 * request when it receives it (phase `received`), acts, then reports the outcome (phase `acted`),
 * as agent reload does; a window without one declines. The result counts the windows that
 * reported acting; a claim without an outcome is "outcome unknown", never "nothing changed".
 * An ack without a phase (an older window) claims and completes at once.
 */
export function registerWebsiteLiveViewIntents(
  controlSurface: ControlSurface,
  deps: {
    publishSyncEvent?: (payload: SyncEventPayload) => number
    /** Tests shorten or lengthen the windows instead of racing real time. */
    websiteLiveViewWindows?: { answerMs: number; outcomeMs: number }
  },
): {
  /** `caller`: who asked, counted against its own share of pending requests (`windowIntentCaller`). */
  dispatch: (intent: WebsiteLiveViewIntent, caller?: string) => Promise<WindowIntentReport>
} {
  const requests = new WindowIntentRequests()
  registerOperation(controlSurface, websiteLiveViewAckOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) => {
      if (!input.applied) {
        requests.decline(input.requestId)
        return { recorded: true }
      }
      const outcome =
        input.error === undefined
          ? { ok: true as const }
          : { ok: false as const, message: input.error }
      if (input.phase === 'acted') {
        return {
          recorded:
            input.claimId !== undefined &&
            requests.complete(input.requestId, input.claimId, outcome),
        }
      }
      const claim = requests.claim(input.requestId, claimantKey(ctx, input.clientId))
      if (!claim.granted) {
        return { recorded: false }
      }
      if (input.phase === 'received') {
        return { recorded: true, claimId: claim.claimId }
      }
      return { recorded: requests.complete(input.requestId, claim.claimId, outcome) }
    },
  })
  return {
    dispatch: async (intent, caller) => {
      const request = requests.open(intent.nodeId, 'every', caller)
      let notified: number
      try {
        notified =
          deps.publishSyncEvent?.({
            type: 'website.liveView',
            requestId: request.requestId,
            ...intent,
          }) ?? 0
      } catch (error) {
        // A request that was never broadcast never settles: release the caller's slot.
        request.expire()
        throw error
      }
      request.notified(notified)
      return await request.settle({
        claimWindowMs: deps.websiteLiveViewWindows?.answerMs ?? ANSWER_WINDOW_MS,
        outcomeWindowMs: deps.websiteLiveViewWindows?.outcomeMs ?? OUTCOME_WINDOW_MS,
      })
    },
  }
}
