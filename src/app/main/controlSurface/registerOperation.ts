import type * as z from 'zod'
import type { SchemaOperation } from '../../../shared/contracts/controlSurface/operations/defineOperation'
import {
  describeInputIssues,
  inputIssuesText,
} from '../../../shared/contracts/controlSurface/operations/inputIssues'
import type { ControlSurfaceOperationKind } from '../../../shared/contracts/controlSurface'
import type { FileBytesOperationId } from '../../../shared/contracts/controlSurface/fileContent'
import type { AppErrorCode, ReadFileBytesResult } from '../../../shared/contracts/dto'
import { createAppError, OpenCoveAppError } from '../../../shared/errors/appError'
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

/**
 * What `normalize` refuses is refused input, as what the schema refuses is: the operation has not
 * started. Callers read that from the code `common.invalid_input` or from `details.issues`, so a
 * refusal that shows neither gets an issue. One with details of its own keeps them. An error of
 * another class (TypeError) is a fault of the check, which says nothing about the input.
 */
function refusedInput(error: unknown, invalidInputCode: () => AppErrorCode): unknown {
  const issuesOf = (message: string) => ({ issues: [{ path: [], code: 'custom', message }] })
  if (error instanceof OpenCoveAppError) {
    const { code, params, details, debugMessage } = error
    return code === 'common.invalid_input' || details !== undefined
      ? error
      : createAppError(code, {
          params,
          debugMessage,
          details: issuesOf(debugMessage ?? error.message),
        })
  }
  return error instanceof Error && error.name === 'Error'
    ? createAppError(invalidInputCode(), {
        debugMessage: error.message,
        details: issuesOf(error.message),
      })
    : error
}

/**
 * What an operation does with accepted input. `defaultErrorCode` is for a failure that it did not
 * foresee: that never says that the input is at fault, or that nothing was changed.
 */
export type OperationHandler<Input, Result> = Pick<
  ControlSurfaceHandler<Input, Result>,
  'handle'
> & { defaultErrorCode: Exclude<AppErrorCode, 'common.invalid_input'> }

export function registerOperation<
  Id extends string,
  Kind extends ControlSurfaceOperationKind,
  Wire extends z.ZodType,
  Input,
  Result,
>(
  controlSurface: ControlSurface,
  operation: SchemaOperation<Id, Kind, Wire, Input>,
  handler: OperationHandler<Input, Result> & RawBytesNeedTheEncoder<Id, Result>,
): void {
  controlSurface.register(operation.id, {
    ...handler,
    kind: operation.kind,
    validate: payload => {
      const { invalidInputCode = 'common.invalid_input' } = operation
      const codeOfRefusal = () =>
        typeof invalidInputCode === 'function' ? invalidInputCode(payload) : invalidInputCode
      const result = operation.input.safeParse(payload)
      if (!result.success) {
        const issues = describeInputIssues(operation.input, payload, result.error)
        throw createAppError(codeOfRefusal(), {
          debugMessage: `Invalid payload for ${operation.id}: ${inputIssuesText(issues)}`,
          details: { issues },
        })
      }
      try {
        return operation.normalize(result.data)
      } catch (error) {
        throw refusedInput(error, codeOfRefusal)
      }
    },
  })
}
