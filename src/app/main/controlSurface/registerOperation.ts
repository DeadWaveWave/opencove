import type * as z from 'zod'
import type { SchemaOperation } from '../../../shared/contracts/controlSurface/operations/defineOperation'
import {
  describeInputIssues,
  inputIssuesText,
} from '../../../shared/contracts/controlSurface/operations/inputIssues'
import type { ControlSurfaceOperationKind } from '../../../shared/contracts/controlSurface'
import { createAppError } from '../../../shared/errors/appError'
import type { ControlSurface } from './controlSurface'
import type { ControlSurfaceHandler } from './types'

export function registerOperation<
  Id extends string,
  Kind extends ControlSurfaceOperationKind,
  Wire extends z.ZodType,
  Input,
  Result,
>(
  controlSurface: ControlSurface,
  operation: SchemaOperation<Id, Kind, Wire, Input>,
  handler: Pick<ControlSurfaceHandler<Input, Result>, 'handle' | 'defaultErrorCode'>,
): void {
  controlSurface.register(operation.id, {
    ...handler,
    kind: operation.kind,
    validate: payload => {
      const result = operation.input.safeParse(payload)
      if (!result.success) {
        const issues = describeInputIssues(operation.input, payload, result.error)
        const { invalidInputCode = 'common.invalid_input' } = operation
        throw createAppError(
          typeof invalidInputCode === 'function' ? invalidInputCode(payload) : invalidInputCode,
          {
            debugMessage: `Invalid payload for ${operation.id}: ${inputIssuesText(issues)}`,
            details: { issues },
          },
        )
      }
      return operation.normalize(result.data)
    },
  })
}
