import type { AppErrorDescriptor } from '../contracts/dto/error'

/**
 * The translation key of a file above the size a read carries; null for any other error. Every
 * renderer error formatter reads this one mapping: the registry text is English only (#999).
 */
export function fileRequestMessageKey(
  error: Pick<AppErrorDescriptor, 'code' | 'params'>,
): 'messages.fileTooLargeToRead' | null {
  return error.code.startsWith('filesystem.read_file_') && error.params?.reason === 'too_large'
    ? 'messages.fileTooLargeToRead'
    : null
}
