import {
  publicTerminalSpawnApplicationError,
  terminalSpawnApplicationDescriptor,
  type TerminalSpawnApplicationReason,
} from './terminalSpawnErrorReasons'
import type { AppErrorCode } from '../contracts/dto'
import { createAppError, toAppErrorDescriptor } from './appError'
import { readUnknownOutcome } from './unknownOutcome'
import { SessionRegistrationRejectedError } from '../runtime/sessionRegistrationOwner'

export { publicTerminalSpawnApplicationError } from './terminalSpawnErrorReasons'

export function createTerminalSpawnApplicationError(reason: TerminalSpawnApplicationReason) {
  return createAppError(terminalSpawnApplicationDescriptor(reason))
}

/** A launch for a Space whose folder is outside its Worker's mount (the registry reason). */
export function isSpaceOutsideWorkerMountError(error: unknown): boolean {
  const details = publicTerminalSpawnApplicationError(error)?.details as
    | { reason?: unknown }
    | undefined
  return details?.reason === 'space_outside_worker_mount'
}

/**
 * The translation key of the refusal above, or null for any other error. The one mapping every
 * renderer error formatter reads (#892): the registry text is English only and must never reach a
 * zh-CN window.
 */
export function spaceOutsideWorkerMountMessageKey(
  error: unknown,
): 'messages.spaceOutsideWorkerMount' | null {
  return isSpaceOutsideWorkerMountError(error) ? 'messages.spaceOutsideWorkerMount' : null
}

/**
 * Expose error codes, fixed lifecycle text and the mark of an unknown outcome, never private process
 * argv/env from errors.
 */
export function publicTerminalSpawnError(error: unknown, fallback: AppErrorCode) {
  const application = publicTerminalSpawnApplicationError(error)
  if (application) {
    return createAppError(application)
  }
  const debugMessage =
    error instanceof SessionRegistrationRejectedError
      ? error.disposition === 'completed'
        ? 'The session completed before spawn registration.'
        : 'The session lost its owner before spawn registration.'
      : undefined
  const descriptor = toAppErrorDescriptor(error, fallback)
  const unknown = readUnknownOutcome(descriptor)
  return createAppError(descriptor.code, {
    debugMessage,
    ...(unknown ? { details: unknown } : {}),
  })
}
