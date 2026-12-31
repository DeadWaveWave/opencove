// @vitest-environment node
import { randomBytes } from 'node:crypto'
import { truncate } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAX_FILE_BYTES_IN_ANSWER } from '../../../src/shared/contracts/controlSurface/fileContent'
import {
  startRemoteFileContentFixture,
  type RemoteFileContentFixture,
} from './remoteFileContent.testUtils'

// #999: a file of another Worker crossed the line as one key per byte.

let fixture: RemoteFileContentFixture
beforeAll(async () => {
  fixture = await startRemoteFileContentFixture()
})
afterAll(async () => {
  await fixture.dispose()
})

const readBytes = (mountId: string, uri: string) => ({
  id: 'filesystem.readFileBytesInMount',
  payload: { mountId, uri },
})
const envelope = (value: unknown) =>
  `${JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value })}\n`

describe('a file on a remote Worker', () => {
  it('crosses the line in about its own size', async () => {
    const bytes = randomBytes(300_000)
    const uri = await fixture.write('picture.png', bytes)
    fixture.line.state.received = 0

    const answer = await fixture.post(fixture.home, readBytes(fixture.remoteMountId, uri))

    expect(answer.status).toBe(200)
    const { value } = JSON.parse(answer.text)
    expect(Buffer.from(Object.values(value.bytes as Record<string, number>))).toEqual(bytes)
    expect(fixture.line.state.received).toBeLessThan(bytes.length * 1.4)
  })
})

describe('the bytes of a file in an answer', () => {
  it.each([0, 1, 2, 3, 3 * 256 * 1024 - 1, 3 * 256 * 1024 + 1])(
    'are base64 for a caller that asks for it: %i bytes',
    async size => {
      const bytes = randomBytes(size)
      const uri = await fixture.write('any.bin', bytes)

      const answer = await fixture.post(fixture.remote, {
        id: 'filesystem.readFileBytes',
        payload: { uri },
        clientFeatures: { fileContentV1: true },
      })

      expect(answer.text).toBe(envelope({ bytes: { base64: bytes.toString('base64') } }))
      expect(answer.headers.get('content-type')).toBe('application/json; charset=utf-8')
    },
  )

  it('keep their earlier form for a caller that does not', async () => {
    const bytes = randomBytes(1_000)
    const uri = await fixture.write('any.bin', bytes)
    const earlier = envelope({ bytes: Object.fromEntries(bytes.entries()) })

    const answers = await Promise.all([
      fixture.post(fixture.remote, { id: 'filesystem.readFileBytes', payload: { uri } }),
      fixture.post(fixture.home, readBytes(fixture.remoteMountId, uri)),
      fixture.post(fixture.home, readBytes(fixture.localMountId, uri)),
    ])

    expect(answers.map(answer => answer.text)).toEqual([earlier, earlier, earlier])
  })

  it('are refused by size, before they are read', async () => {
    const uri = await fixture.write('film.mp4', '')
    await truncate(fileURLToPath(uri), MAX_FILE_BYTES_IN_ANSWER + 1)

    const answers = await Promise.all([
      fixture.post(fixture.home, readBytes(fixture.remoteMountId, uri)),
      fixture.post(fixture.home, readBytes(fixture.localMountId, uri)),
    ])

    for (const answer of answers) {
      expect(JSON.parse(answer.text.slice(0, 500))).toEqual({
        __opencoveControlEnvelope: true,
        ok: false,
        error: { code: 'filesystem.read_file_bytes_failed', params: { reason: 'too_large' } },
      })
    }
  })

  it('keep the cause of a read that fails', async () => {
    const uri = await fixture.write('gone.bin', '')
    const answer = await fixture.post(
      fixture.home,
      readBytes(fixture.remoteMountId, `${uri}-missing`),
    )

    expect(JSON.parse(answer.text).error).toEqual({
      code: 'filesystem.read_file_bytes_failed',
      params: { reason: 'not_found' },
    })
  })
})
