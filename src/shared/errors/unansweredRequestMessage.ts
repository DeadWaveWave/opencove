import { isAppErrorDescriptor, OpenCoveAppError } from './appError'
import { RendererTransportError } from './rendererTransportError'
import { readUnknownOutcome } from './unknownOutcome'

const MESSAGE_KEYS = {
  timedOut: 'messages.workerRequestTimedOut',
  timedOutChange: 'messages.workerRequestOutcomeUnknown',
  unknownChange: 'messages.changeOutcomeUnknown',
  tooLarge: 'messages.fileTooLargeToRead',
} as const

/**
 * The translation key of a request without a clear answer, or of a file above the size a read carries;
 * null for any other error. The app's and the canvas' `toErrorMessage` read this one mapping: the
 * registry text and the text of the error itself are English only (#999).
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
  if (error.code === 'worker.unavailable') {
    return readUnknownOutcome(error) ? MESSAGE_KEYS.unknownChange : null
  }
  return error.code.startsWith('filesystem.read_file_') && error.params?.reason === 'too_large'
    ? MESSAGE_KEYS.tooLarge
    : null
}
