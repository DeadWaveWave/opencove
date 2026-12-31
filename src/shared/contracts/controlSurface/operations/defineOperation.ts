import type * as z from 'zod'
import type { AppErrorCode } from '../../dto'
import type { ControlSurfaceOperationKind } from '../../controlSurface'
import { toAppErrorDescriptor } from '../../../errors/appError'

export type OperationScope = 'read' | 'interact' | 'admin'
export type OperationAvailability =
  | 'always'
  | 'desktop-managed-worker'
  | 'managed-runtime'
  | 'worker-process'
  | 'debug'
export interface OperationMeta<Id extends string, Kind extends ControlSurfaceOperationKind> {
  id: Id
  kind: Kind
  scope: OperationScope
  summary: string
  availability: OperationAvailability
}
export interface SchemaOperation<
  Id extends string,
  Kind extends ControlSurfaceOperationKind,
  Wire extends z.ZodType,
  Input,
> extends OperationMeta<Id, Kind> {
  contract: 'schema'
  input: Wire
  normalize: (wire: z.output<Wire>) => Input
  errors: readonly AppErrorCode[]
  /**
   * The code of a request that `input`, or `normalize` with a plain error, refuses;
   * `common.invalid_input` unless given. Callers branch on it. A function, for an operation whose
   * code depends on what is wrong with the request.
   */
  invalidInputCode?: AppErrorCode | ((payload: unknown) => AppErrorCode)
}
export function defineOperation<
  const Id extends string,
  const Kind extends ControlSurfaceOperationKind,
  Wire extends z.ZodType,
  Input = z.output<Wire>,
>(
  definition: OperationMeta<Id, Kind> & {
    input: Wire
    errors: readonly AppErrorCode[]
    normalize: (wire: z.output<Wire>) => Input
    invalidInputCode?: SchemaOperation<Id, Kind, Wire, Input>['invalidInputCode']
  },
): Readonly<SchemaOperation<Id, Kind, Wire, Input>>
export function defineOperation<
  const Id extends string,
  const Kind extends ControlSurfaceOperationKind,
  Wire extends z.ZodType,
>(
  definition: OperationMeta<Id, Kind> & { input: Wire; errors: readonly AppErrorCode[] },
): Readonly<SchemaOperation<Id, Kind, Wire, z.output<Wire>>>
export function defineOperation(
  definition: OperationMeta<string, ControlSurfaceOperationKind> & {
    input: z.ZodType
    errors: readonly AppErrorCode[]
    normalize?: (wire: never) => unknown
  },
) {
  return Object.freeze({
    ...definition,
    contract: 'schema' as const,
    normalize: definition.normalize ?? ((wire: unknown) => wire),
  })
}

/** For `invalidInputCode`: the code `normalize` gives the request, or `otherwise` for an error without one. */
export function codeFrom(normalize: (payload: unknown) => unknown, otherwise: AppErrorCode) {
  return (payload: unknown): AppErrorCode => {
    try {
      normalize(payload)
      return 'common.invalid_input'
    } catch (error) {
      return toAppErrorDescriptor(error, otherwise).code
    }
  }
}
