import { expect, it } from 'vitest'
import {
  readFileBytesUseCase,
  readFileTextUseCase,
} from '../../../../src/contexts/filesystem/application/usecases'
import type { FileSystemPort } from '../../../../src/contexts/filesystem/application/ports'

// #999: Node refuses a file above 2 GiB, and a text above the longest string, with its own codes.
it.each(['ERR_FS_FILE_TOO_LARGE', 'ERR_STRING_TOO_LONG'])(
  'says that a file is too large when Node refuses to read it: %s',
  async code => {
    const refuse = async () => {
      throw Object.assign(new RangeError('Refused'), { code })
    }
    const port = { readFileBytes: refuse, readFileText: refuse } as unknown as FileSystemPort
    const input = { uri: 'file:///example/film.mp4' }

    await expect(readFileBytesUseCase(port, input)).rejects.toMatchObject({
      code: 'filesystem.read_file_bytes_failed',
      params: { reason: 'too_large' },
    })
    await expect(readFileTextUseCase(port, input)).rejects.toMatchObject({
      code: 'filesystem.read_file_text_failed',
      params: { reason: 'too_large' },
    })
  },
)
