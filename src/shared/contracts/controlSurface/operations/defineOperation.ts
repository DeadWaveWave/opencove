import type * as z from 'zod'
import type { AppErrorCode } from '../../dto'
import type { ControlSurfaceOperationKind } from '../../controlSurface'
import { toAppErrorDescriptor } from '../../../errors/appError'
import type { CompatId } from '../../../compat/compatId'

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
   * The code of a request that `input` refuses; `common.invalid_input` unless given. Callers branch
   * on it. A function, for an operation whose code depends on what is wrong with the request.
   */
  invalidInputCode?: AppErrorCode | ((payload: unknown) => AppErrorCode)
  // @compat control-surface-legacy-validation
  /** Migration hook: inspect raw keys and reproduce legacy errors. Cannot override schema rejection. */
  legacyNormalize?: (payload: unknown) => Input
}
// @compat control-surface-legacy-validation
export interface LegacyOperation<
  Id extends string,
  Kind extends ControlSurfaceOperationKind,
> extends OperationMeta<Id, Kind> {
  contract: 'legacy'
}
// @compat control-surface-legacy-validation
/** A legacy hook is only accepted together with the registry entry that bounds its lifetime. */
type LegacyNormalizeDefinition<Input> =
  | { legacyNormalize?: undefined; compat?: undefined }
  | { legacyNormalize: (payload: unknown) => Input; compat: CompatId }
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
  } & /* @compat control-surface-legacy-validation */ LegacyNormalizeDefinition<Input>,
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
    // @compat control-surface-legacy-validation
    legacyNormalize?: (payload: unknown) => unknown
    // @compat control-surface-legacy-validation
    compat?: CompatId
  },
) {
  // The registry id only bounds the hook's lifetime in CI; it never reaches the operation object.
  // @compat control-surface-legacy-validation
  const { compat, ...operation } = definition
  // @compat control-surface-legacy-validation
  void compat
  return Object.freeze({
    ...operation,
    contract: 'schema' as const,
    normalize: operation.normalize ?? ((wire: unknown) => wire),
  })
}
// @compat control-surface-legacy-validation
export function defineLegacyOperation<
  const Id extends string,
  const Kind extends ControlSurfaceOperationKind,
>(definition: OperationMeta<Id, Kind> & { compat: CompatId }): Readonly<LegacyOperation<Id, Kind>> {
  const { compat, ...operation } = definition
  void compat
  return Object.freeze({ ...operation, contract: 'legacy' as const })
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
