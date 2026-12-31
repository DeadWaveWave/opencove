import type { ControlSurface } from '../../src/app/main/controlSurface/controlSurface'
import { registerOperation } from '../../src/app/main/controlSurface/registerOperation'

type Operation = Parameters<typeof registerOperation>[1]

/** What the Worker hands the operation's handler for `payload`; throws the refusal it answers. */
export function validateOperationInput(operation: unknown, payload: unknown): unknown {
  let validate: (payload: unknown) => unknown = () => undefined
  const surface = {
    register(_id, handler) {
      validate = handler.validate
    },
  } as ControlSurface
  registerOperation(surface, operation as Operation, {
    handle: () => undefined,
    defaultErrorCode: 'common.unexpected',
  })
  return validate(payload)
}
