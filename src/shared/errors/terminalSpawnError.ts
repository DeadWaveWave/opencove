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

export const OUTSIDE_MOUNT_MESSAGE_KEYS = {
  space_outside_worker_mount: 'messages.spaceOutsideWorkerMount',
  directory_outside_worker_mount: 'messages.directoryOutsideWorkerMount',
  directory_outside_local_mount: 'messages.directoryOutsideLocalMount',
} as const satisfies Partial<Record<TerminalSpawnApplicationReason, string>>

type OutsideMountReason = keyof typeof OUTSIDE_MOUNT_MESSAGE_KEYS
export type OutsideMountMessageKey = (typeof OUTSIDE_MOUNT_MESSAGE_KEYS)[OutsideMountReason]

/**
 * The translation key of a launch refused because its location does not hold its folder, or null for
 * any other error. The one mapping every renderer error formatter reads (#892): the registry text is
 * English only and must never reach a zh-CN window.
 */
export function outsideMountMessageKey(error: unknown): OutsideMountMessageKey | null {
  const details = publicTerminalSpawnApplicationError(error)?.details as
    | { reason?: string }
    | undefined
  const reason = details?.reason
  return reason !== undefined && Object.hasOwn(OUTSIDE_MOUNT_MESSAGE_KEYS, reason)
    ? OUTSIDE_MOUNT_MESSAGE_KEYS[reason as OutsideMountReason]
    : null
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
