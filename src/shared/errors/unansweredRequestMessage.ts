import { isAppErrorDescriptor, OpenCoveAppError } from './appError'
import { RendererTransportError } from './rendererTransportError'
import { readUnknownOutcome } from './unknownOutcome'

const MESSAGE_KEYS = {
  timedOut: 'messages.workerRequestTimedOut',
  timedOutChange: 'messages.workerRequestOutcomeUnknown',
  unknownChange: 'messages.changeOutcomeUnknown',
  tooLarge: 'messages.fileTooLargeToRead',
  storageUnavailable: 'persistence.unavailable',
} as const

/**
 * The translation key of a request without a clear answer, of a file above the size a read carries, or
 * of a workspace that cannot be read or saved; null for any other error. The registry text and the
 * text of the error itself are English only (#999).
 */
export function unansweredRequestMessageKey(
  error: unknown,
): (typeof MESSAGE_KEYS)[keyof typeof MESSAGE_KEYS] | null {
  if (error instanceof RendererTransportError) {
    return MESSAGE_KEYS.unknownChange
  }
  if (!(error instanceof OpenCoveAppError) && !isAppErrorDescriptor(error)) {
    return null
  }
  if (error.code === 'worker.request_timeout') {
    return readUnknownOutcome(error) ? MESSAGE_KEYS.timedOutChange : MESSAGE_KEYS.timedOut
  }
  if (error.code === 'worker.unavailable' || error.code === 'terminal.kill_failed') {
    return readUnknownOutcome(error) ? MESSAGE_KEYS.unknownChange : null
  }
  if (error.code === 'persistence.unavailable') {
    return MESSAGE_KEYS.storageUnavailable
  }
  return error.code.startsWith('filesystem.read_file_') && error.params?.reason === 'too_large'
    ? MESSAGE_KEYS.tooLarge
    : null
}

/**
 * Whether the text for this error says that nobody knows what became of the change. A window never puts
 * "… failed" in front of such a text, and starts nothing in place of what may be running.
 */
export function isOutcomeUnknown(error: unknown): boolean {
  const key = unansweredRequestMessageKey(error)
  return (
    key === MESSAGE_KEYS.unknownChange ||
    key === MESSAGE_KEYS.timedOutChange ||
    (error as { code?: unknown } | null | undefined)?.code === 'agent.managed_launch_commit_failed'
  )
}
