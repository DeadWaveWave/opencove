import {
  createAppError,
  OpenCoveAppError,
  toAppErrorDescriptor,
} from '../../../../shared/errors/appError'
import { readUnknownOutcome } from '../../../../shared/errors/unknownOutcome'

const UNSTARTED = {
  'terminal.spawn_failed': 'The terminal could not be started; nothing was created.',
  'agent.launch_failed': 'The agent could not be started; nothing was created.',
} as const

const MAX_REASON_LENGTH = 300

/**
 * A runtime that failed to start before its node was committed leaves nothing behind: no node, no
 * session (cleanupUncommittedSpawn already ran). Say so, keep the runtime's own reason, and mark
 * the failure retryable, because sending the same create again cannot duplicate anything.
 * Every other error (refusals with their own reason, lifecycle fences, a start whose outcome is not
 * known) passes through unchanged.
 */
export function uncreatedRuntimeError(error: unknown): unknown {
  if (!(error instanceof OpenCoveAppError) || !Object.hasOwn(UNSTARTED, error.code)) {
    return error
  }
  if (readUnknownOutcome(error)) {
    return error
  }
  const descriptor = toAppErrorDescriptor(error)
  const code = descriptor.code as keyof typeof UNSTARTED
  const reason = descriptor.debugMessage?.trim().slice(0, MAX_REASON_LENGTH)
  const details =
    descriptor.details &&
    typeof descriptor.details === 'object' &&
    !Array.isArray(descriptor.details)
      ? (descriptor.details as Record<string, unknown>)
      : {}
  return createAppError(code, {
    params: descriptor.params,
    details: { ...details, created: false, retryable: true },
    debugMessage: reason ? `${UNSTARTED[code]} Reason: ${reason}` : UNSTARTED[code],
  })
}
