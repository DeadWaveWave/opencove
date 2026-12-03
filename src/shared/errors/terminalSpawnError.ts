import {
  publicTerminalSpawnApplicationError,
  terminalSpawnApplicationDescriptor,
  type TerminalSpawnApplicationReason,
} from './terminalSpawnErrorReasons'
import type { AppErrorCode } from '../contracts/dto'
import { createAppError, toAppErrorDescriptor } from './appError'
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

/** Expose error codes and fixed lifecycle text, never private process argv/env from errors. */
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
  return createAppError(toAppErrorDescriptor(error, fallback).code, { debugMessage })
}
