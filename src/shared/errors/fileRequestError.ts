import type { AppErrorDescriptor } from '../contracts/dto/error'

const MESSAGE_KEYS = {
  timedOut: 'messages.workerRequestTimedOut',
  outcomeUnknown: 'messages.workerRequestOutcomeUnknown',
  tooLarge: 'messages.fileTooLargeToRead',
} as const

/**
 * The translation key of a request that ran out of time at another Worker, or of a file above the
 * size a read carries; null for any other error. The app's and the canvas' `toErrorMessage` read this
 * one mapping: the registry text is English only (#999).
 */
export function fileRequestMessageKey(
  error: Pick<AppErrorDescriptor, 'code' | 'params' | 'details'>,
): (typeof MESSAGE_KEYS)[keyof typeof MESSAGE_KEYS] | null {
  if (error.code === 'worker.request_timeout') {
    const { outcome } = (error.details ?? {}) as { outcome?: unknown }
    return outcome === 'unknown' ? MESSAGE_KEYS.outcomeUnknown : MESSAGE_KEYS.timedOut
  }
  return error.code.startsWith('filesystem.read_file_') && error.params?.reason === 'too_large'
    ? MESSAGE_KEYS.tooLarge
    : null
}
