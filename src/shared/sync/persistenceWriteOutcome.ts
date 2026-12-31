import type { PersistWriteFailureReason, PersistWriteResult } from '../contracts/dto/persistence'
import { OpenCoveAppError, isAppErrorDescriptor, toAppErrorDescriptor } from '../errors/appError'
export type WriteFailure = Extract<PersistWriteResult, { ok: false }>
/** Preserve the submission boundary even when an adapter performs preparatory reads. */
class SubmissionError extends OpenCoveAppError {
  readonly failure: WriteFailure
  readonly original: unknown
  constructor(error: unknown) {
    const failure = persistenceWriteFailure(error, 'unknown')
    super(failure.error)
    this.failure = failure
    this.original = error
    if (error instanceof Error) {
      this.message = error.message
    }
  }
}
export async function submitPersistenceWrite<T>(submit: () => Promise<T>): Promise<T> {
  try {
    return await submit()
  } catch (error) {
    throw new SubmissionError(error)
  }
}
/** Every conflict retry was used up: the write was rejected, and a refresh + rebase should follow. */
export class RevisionConflictExhaustedError extends OpenCoveAppError {
  readonly original: unknown
  constructor(original: unknown) {
    super(toAppErrorDescriptor(original, 'persistence.invalid_state'))
    this.original = original
  }
}

export function persistenceWriteFailure(
  error: unknown,
  fallback: 'unknown' | 'notSubmitted' = 'unknown',
): WriteFailure {
  if (error instanceof SubmissionError) {
    return error.failure
  }
  const descriptor = toAppErrorDescriptor(error, 'persistence.io_failed')
  if (error instanceof RevisionConflictExhaustedError) {
    return { ok: false, reason: 'conflict', error: descriptor, outcome: 'rejected' }
  }
  // Only explicit validation/authority rejections prove that a write did not commit.
  // Error identity, unexpected failures and launch uncertainty do not establish that fact.
  const rejected =
    (isAppErrorDescriptor(error) || error instanceof OpenCoveAppError) &&
    [
      'common.invalid_input',
      'common.forbidden',
      'common.approved_path_required',
      'common.protocol_incompatible',
      'control_surface.unauthorized',
      'persistence.invalid_state',
      'persistence.invalid_node_id',
      'persistence.owned_node_identity_conflict',
      'persistence.quota_exceeded',
      'persistence.payload_too_large',
    ].includes(descriptor.code)
  return { ok: false, reason: 'io', error: descriptor, outcome: rejected ? 'rejected' : fallback }
}
/** Whether the reason alone proves that a write which failed in I/O committed nothing. */
const PROVES_NOTHING_COMMITTED: Record<PersistWriteFailureReason, boolean> = {
  unavailable: true,
  quota: true,
  payload_too_large: true,
  conflict: true,
  io: false,
  unknown: false,
}
/** A store reports only why a write failed; this adds whether it may still have committed. */
export function classifyWriteResult(result: PersistWriteResult): PersistWriteResult {
  if (result.ok || result.outcome) {
    return result
  }
  // The error code decides first: SQLite gives a refused (invalid) write the reason "unknown".
  const failedInIo =
    result.error.code === 'persistence.io_failed' || result.error.code === 'persistence.unavailable'
  return {
    ...result,
    // Without proof the outcome stays unknown, also for a reason this version does not know: the
    // caller then reads the state back. Calling it rejected could drop or repeat a saved write.
    outcome: failedInIo && !PROVES_NOTHING_COMMITTED[result.reason] ? 'unknown' : 'rejected',
  }
}

export function originalSubmissionError(error: unknown): unknown {
  return error instanceof SubmissionError ? error.original : error
}
