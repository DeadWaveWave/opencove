// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import {
  COMMAND_OUTCOME_UNKNOWN_HINT,
  invoke,
  outcomeUnknown,
} from '../../../src/app/cli/core/transport'
import { CliError } from '../../../src/app/cli/core/errors'
import { errorRetryable } from '../../../src/app/cli/core/errorPresentation'
import { identityFixture } from './cliIdentity.helpers'

// #999: the CLI asks for file bytes in their short form and prints them as it always did.

const uri = 'file:///example/picture.png'
const bytes = Uint8Array.from({ length: 300 }, (_, index) => index % 256)
const answer = (value: unknown) =>
  JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value })
const earlierForm = answer({ bytes: Object.fromEntries(bytes.entries()) })
const base64Form = answer({ bytes: { base64: Buffer.from(bytes).toString('base64') } })

afterEach(() => vi.useRealTimers())

/** What `opencove api call` prints for an answer of the Worker, and what it asked for. */
async function printed(raw: string, args: string[] = []) {
  const f = identityFixture(false)
  const requests: Array<{ id: string; clientFeatures?: unknown }> = []
  let stdout = ''
  f.io.stdout = { isTTY: false, write: text => void (stdout += text) }
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? '{}'))
    if (request.id !== 'filesystem.readFileBytes') {
      return await original(url, init)
    }
    requests.push(request)
    return new Response(raw)
  }
  const params = JSON.stringify({ uri })
  const exit = await run(
    ['api', 'call', 'filesystem.readFileBytes', '--input', params, ...args],
    f.io,
  )
  return { exit, stdout, requests }
}

describe('the bytes of a file', () => {
  it.each([[[]], [['--pretty']], [['--fields', 'bytes']]])(
    'are printed as they always were, %j',
    async args => {
      const earlier = await printed(earlierForm, args)
      const now = await printed(base64Form, args)

      expect(now.exit).toBe(0)
      expect(now.stdout).toBe(earlier.stdout)
      expect(now.stdout).toContain('"299"')
      expect(now.requests[0].clientFeatures).toMatchObject({ fileContentV1: true })
    },
  )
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
