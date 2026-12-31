import { errorEvidence } from '../../../shared/errors/systemErrorFields'
import { createRuntimeFailureLog, type RuntimeFailureLog } from './runtimeFailureLog'

/** A failure no handler expected: `code` is what the caller gets in place of the error. */
export type UnexpectedOperationError = { operation: string; code: string; error: unknown }

/**
 * Records each unexpected failure: the type of the error and its system call, never its message or
 * the payload (see `errorEvidence`).
 */
export function createUnexpectedErrorLog(
  log: RuntimeFailureLog = createRuntimeFailureLog(),
): (failure: UnexpectedOperationError) => void {
  return ({ operation, code, error }) =>
    log({
      label: 'unexpected operation error',
      event: 'unexpected-operation-error',
      fields: { operation, code, error: errorEvidence(error) },
    })
}
