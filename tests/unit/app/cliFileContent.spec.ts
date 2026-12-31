// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { byKeyLength } from '../../../src/app/cli/commands/fileBytesByKey'
import { run } from '../../../src/app/cli/core/run'
import {
  COMMAND_OUTCOME_UNKNOWN_HINT,
  invoke,
  outcomeUnknown,
} from '../../../src/app/cli/core/transport'
import { CliError } from '../../../src/app/cli/core/errors'
import { errorRetryable } from '../../../src/app/cli/core/errorPresentation'
import { identityFixture } from './cliIdentity.helpers'

// #999: the CLI asks for file bytes in their short form. It prints them as it always did, or as
// base64 for a caller that asks for that.

const uri = 'file:///example/picture.png'
// Never the byte's own index, so a key printed in place of its byte is seen.
const bytes = Uint8Array.from({ length: 300 }, (_, index) => (index * 7 + 3) % 256)
const answer = (value: unknown) =>
  JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value })
const earlierForm = answer({ bytes: Object.fromEntries(bytes.entries()) })
const base64Form = answer({ bytes: { base64: Buffer.from(bytes).toString('base64') } })

afterEach(() => vi.useRealTimers())

/** What `opencove api call` prints for an answer of the Worker, and what it asked for. */
async function printed(raw: string, args: string[] = [], id = 'filesystem.readFileBytes') {
  const f = identityFixture(false)
  const requests: Array<{ id: string; clientFeatures?: unknown }> = []
  let stdout = ''
  let stderr = ''
  f.io.stdout = { isTTY: false, write: text => void (stdout += text) }
  f.io.stderr = { isTTY: false, write: text => void (stderr += text) }
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? '{}'))
    if (request.id !== id) {
      return await original(url, init)
    }
    requests.push(request)
    return new Response(raw)
  }
  const params = JSON.stringify({ uri })
  const exit = await run(['api', 'call', id, '--input', params, ...args], f.io)
  return { exit, stdout, stderr, requests }
}

describe('the bytes of a file', () => {
  it.each([[[]], [['--pretty']], [['--fields', 'bytes']]])(
    'are printed as they always were, with a notice, %j',
    async args => {
      const earlier = await printed(earlierForm, args)
      const now = await printed(base64Form, args)

      expect(now.exit).toBe(0)
      expect(now.stdout).toBe(earlier.stdout)
      expect(now.stdout).toContain('"299"')
      expect(now.stderr).toBe('This form will change to base64. Use --bytes base64.\n')
      expect(now.requests[0].clientFeatures).toMatchObject({ fileContentV1: true })
    },
  )

  // A Worker from before 0.8.0 sends one key per byte whatever the CLI asks for.
  it.each([
    ['base64', base64Form],
    ['one key per byte', earlierForm],
  ])('are base64 with --bytes base64 when the Worker sent %s', async (_form, raw) => {
    const { exit, stdout, stderr } = await printed(raw, ['--bytes', 'base64'])

    expect(exit).toBe(0)
    expect(stdout).toBe(`{"bytes":{"base64":"${Buffer.from(bytes).toString('base64')}"}}\n`)
    expect(stderr).toBe('')
  })

  it('are printed in the same two forms for a file in a mounted folder', async () => {
    const id = 'filesystem.readFileBytesInMount'

    expect(await printed(base64Form, ['--bytes', 'base64'], id)).toMatchObject({
      stdout: (await printed(base64Form, ['--bytes', 'base64'])).stdout,
      stderr: '',
    })
    expect(await printed(base64Form, [], id)).toMatchObject({
      stdout: (await printed(base64Form)).stdout,
      stderr: 'This form will change to base64. Use --bytes base64.\n',
    })
  })

  it('are complete for a file whose earlier form is longer than any text can be', async () => {
    const file = Buffer.alloc(48 * 1024 * 1024, bytes)
    const raw = answer({ bytes: { base64: file.toString('base64') } })
    const { exit, stdout } = await printed(raw, ['--bytes', 'base64'])

    expect(exit).toBe(0)
    const printedFile = Buffer.from(JSON.parse(stdout).bytes.base64, 'base64')
    expect(printedFile.equals(file)).toBe(true)
  })

  it('are refused at once when no text can hold them with one key per byte', async () => {
    const raw = answer({ bytes: { base64: Buffer.alloc(48_000_000, bytes).toString('base64') } })
    const { exit, stdout, stderr } = await printed(raw)

    expect(stdout).toBe('')
    expect(JSON.parse(stderr).error).toEqual({
      code: 'cli.usage',
      retryable: false,
      message:
        'The file has 48.0 MB, which is too much to print with one JSON key per byte. Use --bytes base64.',
      hint: 'It prints the bytes as base64, for every file the Worker reads.',
      next: [
        `opencove api call filesystem.readFileBytes --input '${JSON.stringify({ uri })}' --bytes base64`,
      ],
    })
    expect(exit).toBe(2)
  })

  it.each([0, 1, 9, 10, 11, 99, 100, 101, 1_000, 12_345])(
    'are measured to the character before they are written: %i bytes',
    count => {
      const result = { bytes: Uint8Array.from({ length: count }, (_, index) => (index * 7) % 256) }

      expect(byKeyLength(result, false)).toBe(JSON.stringify(result).length)
      expect(byKeyLength(result, true)).toBe(JSON.stringify(result, null, 2).length)
    },
  )
})

it.each([
  [
    ['system.ping', '--bytes', 'base64'],
    '--bytes is for the operations that read the bytes of a file: filesystem.readFileBytes, filesystem.readFileBytesInMount.',
  ],
  [['filesystem.readFileBytes', '--bytes', 'hex'], 'Invalid --bytes "hex": expected one of base64'],
  [['filesystem.readBytes', '--bytes', 'base64'], 'Unknown operation: filesystem.readBytes'],
])('refuses --bytes where it says nothing, before connecting: %j', async (args, message) => {
  const f = identityFixture(false)
  let stderr = ''
  f.io.stderr = { isTTY: false, write: text => void (stderr += text) }
  f.io.fetch = vi.fn()

  expect(await run(['api', 'call', ...args], f.io)).toBe(2)
  expect(JSON.parse(stderr).error).toMatchObject({ code: 'cli.usage', message })
  expect(f.io.fetch).not.toHaveBeenCalled()
})

describe('the time limit of a read of file content', () => {
  /** An answer in twenty pieces, one a second. */
  function slowAnswer(init?: RequestInit) {
    const pieces = base64Form.match(new RegExp(`.{1,${Math.ceil(base64Form.length / 20)}}`, 'gs'))!
    return new Response(
      new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason))
        },
        async pull(controller) {
          await new Promise(resolve => setTimeout(resolve, 1_000))
          const piece = pieces.shift()
          if (init?.signal?.aborted) {
            return
          }
          if (piece === undefined) {
            controller.close()
          } else {
            controller.enqueue(new TextEncoder().encode(piece))
          }
        },
      }),
    )
  }
  const read = (options: { timeoutMs: number; timeoutIsTotal?: boolean }) =>
    invoke(
      { endpoint: 'http://fixture', token: 'test' },
      { kind: 'query', id: 'filesystem.readFileBytes', payload: { uri } },
      { ...options, fetch: (async (_url, init) => slowAnswer(init)) as typeof fetch },
    ).catch(error => error)

  it('counts from the last data', async () => {
    vi.useFakeTimers()
    const result = read({ timeoutMs: 3_000 })
    await vi.advanceTimersByTimeAsync(30_000)

    expect(await result).toEqual({ bytes })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is the whole time when the caller chose it', async () => {
    vi.useFakeTimers()
    const result = read({ timeoutMs: 3_000, timeoutIsTotal: true })
    await vi.advanceTimersByTimeAsync(3_000)

    expect(await result).toMatchObject({ code: 'transport.timeout', exitCode: 124 })
  })

  it.each([
    [[], true],
    [['--request-timeout', '3s'], false],
  ])('is chosen with --request-timeout: %j', async (args, arrives) => {
    vi.useFakeTimers()
    const f = identityFixture(false)
    const original = f.io.fetch!
    f.io.fetch = async (url, init) =>
      JSON.parse(String(init?.body ?? '{}')).id === 'filesystem.readFileBytes'
        ? slowAnswer(init)
        : await original(url, init)
    const exit = run(
      ['api', 'call', 'filesystem.readFileBytes', '--input', JSON.stringify({ uri }), ...args],
      f.io,
    )
    await vi.advanceTimersByTimeAsync(40_000)

    expect(await exit).toBe(arrives ? 0 : 124)
  })
})

describe('a Worker behind Home that did not answer in time', () => {
  const refused = (kind: 'query' | 'command', details: unknown) =>
    invoke(
      { endpoint: 'http://fixture', token: 'test' },
      { kind, id: `filesystem.${kind === 'query' ? 'stat' : 'copyEntry'}InMount`, payload: {} },
      {
        timeoutMs: 1_000,
        fetch: (async () =>
          new Response(
            JSON.stringify({ ok: false, error: { code: 'worker.request_timeout', details } }),
          )) as typeof fetch,
      },
    ).catch(error => error as CliError)

  it('is a timeout that a read can repeat', async () => {
    const error = await refused('query', { reason: 'read_timeout' })

    expect(error).toMatchObject({
      code: 'worker.request_timeout',
      exitCode: 124,
      message: 'The Worker did not answer in time.',
      hint: undefined,
    })
    expect(errorRetryable(error, true)).toBe(true)
  })

  it('leaves open what a write did', async () => {
    const error = await refused('command', { outcome: 'unknown' })

    expect(error).toMatchObject({ exitCode: 124, hint: COMMAND_OUTCOME_UNKNOWN_HINT })
    expect(errorRetryable(error, true)).toBe(false)
  })

  // Home asks the other Worker what it supports before it sends some writes (`overwrite`, `recursive`).
  it('does not say that a write was made when only the question before it got no answer', async () => {
    const error = await refused('command', { reason: 'read_timeout' })

    expect(error).toMatchObject({ exitCode: 124, hint: undefined })
    expect(outcomeUnknown(error)).toBe(false)
    expect(errorRetryable(error, true)).toBe(true)
  })
})
