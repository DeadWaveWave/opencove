import { workerShutdownOperation } from '../../../../shared/contracts/controlSurface/operations/domains/worker'
import { createAppError } from '../../../../shared/errors/appError'
import type { ControlSurface } from '../controlSurface'
import { grantManagesWorker } from '../http/sessionGrantControlLevel'
import { registerOperation } from '../registerOperation'

/**
 * `worker.shutdown` is the owner's stop request: it runs the Worker's own disposal path (drain,
 * checkpoint flush, discovery-file cleanup, owner-lock release) where a signal cannot, as on
 * Windows. The owner bearer from the profile's connection file may ask, and so may an agent at the
 * Operator level while the person's `agentWorkerAccess` setting is on. HTTP admission already
 * refuses every other grant, Web sessions and query tokens for `worker.*`; this check also refuses
 * any in-process caller that did not arrive as one of those two.
 */
export function registerWorkerShutdownHandlers(
  surface: ControlSurface,
  options: { requestShutdown: () => void },
): void {
  registerOperation(surface, workerShutdownOperation, {
    handle: ctx => {
      const auth = ctx.requestAuth
      const admittedGrant = auth?.kind === 'session-grant' && grantManagesWorker(auth.control)
      if (auth?.kind !== 'bearer' && !admittedGrant) {
        throw createAppError('control_surface.unauthorized')
      }
      // Let the acknowledgement flush before the listener starts draining.
      setImmediate(options.requestShutdown)
      return { ok: true }
    },
    defaultErrorCode: 'common.unavailable',
  })
}
