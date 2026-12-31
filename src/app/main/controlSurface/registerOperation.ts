import type * as z from 'zod'
import type { SchemaOperation } from '../../../shared/contracts/controlSurface/operations/defineOperation'
import {
  describeInputIssues,
  inputIssuesText,
} from '../../../shared/contracts/controlSurface/operations/inputIssues'
import type { ControlSurfaceOperationKind } from '../../../shared/contracts/controlSurface'
import type { FileBytesOperationId } from '../../../shared/contracts/controlSurface/fileContent'
import type { ReadFileBytesResult } from '../../../shared/contracts/dto'
import { createAppError } from '../../../shared/errors/appError'
import type { ControlSurface } from './controlSurface'
import type { ControlSurfaceHandler } from './types'

/** Whether a result holds raw bytes anywhere. `unknown` says nothing about its content. */
export type HoldsRawBytes<T, Depth extends unknown[] = []> = Depth['length'] extends 12
  ? false
  : unknown extends T
    ? false
    : T extends ArrayBufferView | ArrayBufferLike | Blob
      ? true
      : T extends (...args: never[]) => unknown
        ? false
        : T extends readonly (infer Item)[]
          ? HoldsRawBytes<Item, [...Depth, unknown]>
          : T extends object
            ? HoldsRawBytes<T[keyof T], [...Depth, unknown]>
            : false

/**
 * JSON.stringify writes bytes as one key per byte (#999). Only the transports' encoder may write
 * them, and it reads `bytes` in the results of FILE_BYTES_OPERATIONS: anything else is refused here.
 */
export type RawBytesNeedTheEncoder<Id extends string, Result> =
  true extends HoldsRawBytes<Result>
    ? [Id, Result] extends [FileBytesOperationId, ReadFileBytesResult]
      ? unknown
      : {
          rawBytesInResult: 'List the operation in FILE_BYTES_OPERATIONS and return ReadFileBytesResult'
        }
    : unknown

export function registerOperation<
  Id extends string,
  Kind extends ControlSurfaceOperationKind,
  Wire extends z.ZodType,
  Input,
  Result,
>(
  controlSurface: ControlSurface,
  operation: SchemaOperation<Id, Kind, Wire, Input>,
  handler: Pick<ControlSurfaceHandler<Input, Result>, 'handle' | 'defaultErrorCode'> &
    RawBytesNeedTheEncoder<Id, Result>,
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
