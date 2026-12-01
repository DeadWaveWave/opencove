import { workerShutdownOperation } from '../../../../shared/contracts/controlSurface/operations/domains/worker'
import { createAppError } from '../../../../shared/errors/appError'
import type { ControlSurface } from '../controlSurface'
import { registerOperation } from '../registerOperation'

/**
 * `worker.shutdown` is the owner's stop request: it runs the Worker's own disposal path (drain,
 * checkpoint flush, discovery-file cleanup, owner-lock release) where a signal cannot, as on
 * Windows. Only the owner bearer from the profile's connection file may ask. HTTP admission already
 * refuses grants, Web sessions and query tokens for `worker.*`; this check also refuses any
 * in-process caller that did not arrive on that bearer.
 */
export function registerWorkerShutdownHandlers(
  surface: ControlSurface,
  options: { requestShutdown: () => void },
): void {
  registerOperation(surface, workerShutdownOperation, {
    handle: ctx => {
      if (ctx.requestAuth?.kind !== 'bearer') {
        throw createAppError('control_surface.unauthorized')
      }
      // Let the acknowledgement flush before the listener starts draining.
      setImmediate(options.requestShutdown)
      return { ok: true }
    },
    defaultErrorCode: 'common.unavailable',
  })
}
