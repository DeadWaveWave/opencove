// @vitest-environment node
import { randomBytes } from 'node:crypto'
import { truncate } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as http from '../../../src/app/main/controlSurface/remote/controlSurfaceHttpClient'
import { invokeRemoteValue } from '../../../src/app/main/controlSurface/handlers/filesystemMountSupport'
import type { MountUri } from '../../../src/app/main/controlSurface/topology/fileUriScope'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import { createAppError } from '../../../src/shared/errors/appError'
import { MAX_FILE_BYTES_IN_ANSWER } from '../../../src/shared/contracts/controlSurface/fileContent'
import {
  startRemoteFileContentFixture,
  type RemoteFileContentFixture,
} from './remoteFileContent.testUtils'

// #999: a file of another Worker crossed the line as one key per byte, inside one fixed limit.

let fixture: RemoteFileContentFixture
beforeAll(async () => {
  fixture = await startRemoteFileContentFixture()
})
afterAll(async () => {
  await fixture.dispose()
})
afterEach(() => {
  vi.restoreAllMocks()
  Object.assign(fixture.line.state, { received: 0, bytesPerSecond: 0, silent: false })
})

/** Home waits this long for the other Worker instead of the real 15 s. */
function limitRemoteRequests(timeoutMs: number) {
  const send = http.invokeControlSurface
  vi.spyOn(http, 'invokeControlSurface').mockImplementation((endpoint, request, options) =>
    send(endpoint, request, { ...options, timeoutMs }),
  )
}

const readBytes = (mountId: string, uri: string) => ({
  id: 'filesystem.readFileBytesInMount',
  payload: { mountId, uri },
})
const readText = (mountId: string, uri: string) => ({
  id: 'filesystem.readFileTextInMount',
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

  it('arrives although the transfer takes longer than the limit', async () => {
    limitRemoteRequests(400)
    const bytes = randomBytes(300_000)
    const uri = await fixture.write('film.mp4', bytes)
    fixture.line.state.bytesPerSecond = 300_000

    const answer = await fixture.post(fixture.home, readBytes(fixture.remoteMountId, uri))

    // This caller declares nothing: it gets the answer without a blank before it, as ever.
    expect(answer.text.slice(0, 200)).toMatch(/^\{.*"ok":true/)
  })

  it('arrives as text although the transfer takes longer than the limit', async () => {
    limitRemoteRequests(400)
    const content = 'a line of text\n'.repeat(20_000)
    const uri = await fixture.write('long.txt', content)
    fixture.line.state.bytesPerSecond = 300_000

    const answer = await fixture.post(fixture.home, readText(fixture.remoteMountId, uri))

    expect(JSON.parse(answer.text)).toMatchObject({ ok: true, value: { content } })
  })

  it('keeps the program that asked Home waiting for as long as it arrives', async () => {
    const bytes = randomBytes(300_000)
    const uri = await fixture.write('slow.png', bytes)
    fixture.line.state.bytesPerSecond = 160_000

    const { httpStatus, result } = await http.invokeControlSurface(
      { hostname: '127.0.0.1', port: fixture.home.port, token: fixture.home.token },
      { kind: 'query', ...readBytes(fixture.remoteMountId, uri) },
      { timeoutMs: 1_600 },
    )

    expect(httpStatus).toBe(200)
    expect(result).toEqual({
      __opencoveControlEnvelope: true,
      ok: true,
      value: { bytes: new Uint8Array(bytes) },
    })
  })

  it('says that time ran out when the Worker stops answering', async () => {
    limitRemoteRequests(300)
    const uri = await fixture.write('note.txt', 'text')
    fixture.line.state.silent = true

    const read = await fixture.post(fixture.home, readBytes(fixture.remoteMountId, uri))
    const write = await fixture.post(fixture.home, {
      kind: 'command',
      id: 'filesystem.createDirectoryInMount',
      payload: { mountId: fixture.remoteMountId, uri: `${uri}-folder` },
    })
    const unsent = await fixture.post(fixture.home, {
      kind: 'command',
      id: 'filesystem.writeFileTextInMount',
      payload: { mountId: fixture.remoteMountId, uri, content: 'new', overwrite: true },
    })

    expect(JSON.parse(read.text).error).toEqual({
      code: 'worker.request_timeout',
      details: { reason: 'read_timeout' },
    })
    // Nothing says whether the other Worker made the folder.
    expect(JSON.parse(write.text).error).toEqual({
      code: 'worker.request_timeout',
      details: { outcome: 'unknown', lostAnswer: 'home_to_worker' },
    })
    // Home asks first whether the other Worker knows `overwrite`: the write itself never left.
    expect(JSON.parse(unsent.text).error).toEqual({
      code: 'worker.request_timeout',
      details: { reason: 'read_timeout' },
    })
  })

  it('still counts the limit of any other operation from the request', async () => {
    limitRemoteRequests(400)
    const [uri] = await Promise.all(
      Array.from({ length: 100 }, (_, index) => fixture.write(`entry-${index}.txt`, 'text')),
    )
    // The list of about 10 kB has begun long before the limit and ends long after it.
    fixture.line.state.bytesPerSecond = 8_000

    const answer = await fixture.post(fixture.home, {
      id: 'filesystem.readDirectoryInMount',
      payload: { mountId: fixture.remoteMountId, uri: uri.slice(0, uri.lastIndexOf('/')) },
    })

    expect(fixture.line.state.received).toBeGreaterThan(1_000)
    expect(JSON.parse(answer.text).error?.code).toBe('worker.request_timeout')
  })

  it('stops crossing the line when its caller leaves', async () => {
    const bytes = randomBytes(3_000_000)
    const uri = await fixture.write('large.png', bytes)
    fixture.line.state.received = 0
    fixture.line.state.bytesPerSecond = 1_000_000
    const caller = new AbortController()

    const answer = fixture.post(fixture.home, readBytes(fixture.remoteMountId, uri), {
      signal: caller.signal,
    })
    await vi.waitFor(() => expect(fixture.line.state.received).toBeGreaterThan(200_000), 5_000)
    caller.abort()
    await expect(answer).rejects.toThrow()

    await delay(300)
    const { received } = fixture.line.state
    await delay(300)
    expect(fixture.line.state.received).toBe(received)
    expect(received).toBeLessThan(bytes.length)
  })
})

it('a transfer whose caller loses its access says so, not that the Worker is unavailable', async () => {
  const uri = await fixture.write('large.png', randomBytes(1_000_000))
  fixture.line.state.bytesPerSecond = 500_000
  const access = new AbortController()

  const read = invokeRemoteValue({
    topology: {
      resolveRemoteEndpointConnection: async () => ({
        hostname: '127.0.0.1',
        port: fixture.line.port,
        token: fixture.remote.token,
      }),
    } as unknown as WorkerTopologyStore,
    endpointId: 'remote',
    kind: 'query',
    id: 'filesystem.readFileBytes',
    payload: { uri: uri as MountUri },
    signal: access.signal,
    assertActive: () => {
      if (access.signal.aborted) {
        throw createAppError('control_surface.unauthorized')
      }
    },
    onData: () => access.abort(),
  })

  await expect(read).rejects.toMatchObject({ code: 'control_surface.unauthorized' })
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
