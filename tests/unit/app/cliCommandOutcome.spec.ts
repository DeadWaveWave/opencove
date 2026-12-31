// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  COMMAND_OUTCOME_UNKNOWN_HINT,
  invoke,
  outcomeUnknown,
} from '../../../src/app/cli/core/transport'
import { errorTargets } from '../../../src/app/cli/commands/errorTargets'
import { CliError } from '../../../src/app/cli/core/errors'
import { errorRetryable } from '../../../src/app/cli/core/errorPresentation'

const connection = { endpoint: 'http://fixture', token: 'test' }
const request = (kind: 'query' | 'command') =>
  kind === 'query'
    ? { kind, id: 'node.list', payload: {} }
    : { kind, id: 'node.create', payload: { kind: 'note' } }
const send = (kind: 'query' | 'command', fetch: typeof globalThis.fetch, timeoutMs = 1000) =>
  invoke(connection, request(kind), { timeoutMs, fetch }).catch(error => error as CliError)
const failing = (cause: unknown) =>
  vi.fn(async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause })
  }) as unknown as typeof globalThis.fetch

afterEach(() => vi.useRealTimers())

describe('a command whose answer did not come back', () => {
  it('a timeout: the outcome is unknown, with the read-first hint', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(
      async (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          }),
        ),
    ) as unknown as typeof globalThis.fetch
    const pending = send('command', fetch, 10)
    await vi.advanceTimersByTimeAsync(10)
    const error = await pending
    expect(error).toMatchObject({
      code: 'transport.timeout',
      exitCode: 124,
      message: 'Request timed out',
      hint: COMMAND_OUTCOME_UNKNOWN_HINT,
      details: { outcome: 'unknown', lostAnswer: 'cli_to_home' },
    })
    expect(outcomeUnknown(error)).toBe(true)
    expect(errorRetryable(error, true)).toBe(false)
  })

  it('a reset connection: unreachable, the outcome is unknown', async () => {
    const error = await send('command', failing({ code: 'ECONNRESET' }))
    expect(error).toMatchObject({
      code: 'context.unreachable',
      exitCode: 3,
      hint: COMMAND_OUTCOME_UNKNOWN_HINT,
      details: { endpoint: 'http://fixture', outcome: 'unknown', lostAnswer: 'cli_to_home' },
    })
    expect(outcomeUnknown(error)).toBe(true)
  })

  it('an invalid response: the outcome is unknown', async () => {
    const fetch = vi.fn(
      async () => new Response(JSON.stringify({ unexpected: true })),
    ) as unknown as typeof globalThis.fetch
    const error = await send('command', fetch)
    expect(error).toMatchObject({
      code: 'transport.invalid_response',
      hint: COMMAND_OUTCOME_UNKNOWN_HINT,
      details: { outcome: 'unknown', lostAnswer: 'cli_to_home' },
    })
    expect(outcomeUnknown(error)).toBe(true)
  })

  it('an interrupt after the command was sent: the outcome is unknown', async () => {
    const stop = new AbortController()
    const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      // The request is on its way when the caller interrupts.
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        stop.abort()
      })
    }) as unknown as typeof globalThis.fetch
    const error = await invoke(connection, request('command'), {
      timeoutMs: 1000,
      fetch,
      signal: stop.signal,
    }).catch(caught => caught as CliError)
    expect(error).toMatchObject({
      code: 'cli.interrupted',
      exitCode: 130,
      hint: COMMAND_OUTCOME_UNKNOWN_HINT,
      details: { outcome: 'unknown', lostAnswer: 'cli_to_home' },
    })
    expect(outcomeUnknown(error)).toBe(true)
  })

  it('the hint reads as one plain sentence', () => {
    expect(COMMAND_OUTCOME_UNKNOWN_HINT).toBe(
      'The Worker may have applied this request: read the current state before sending it again.',
    )
  })
})

describe('a command whose answer was lost behind Home', () => {
  const answering = (error: Record<string, unknown>) =>
    vi.fn(
      async () =>
        new Response(JSON.stringify({ __opencoveControlEnvelope: true, ok: false, error })),
    ) as unknown as typeof globalThis.fetch
  const details = { outcome: 'unknown', lostAnswer: 'home_to_worker' }

  it('says what is not known, not that a target is unavailable', async () => {
    const error = await invoke(
      connection,
      { kind: 'command', id: 'node.create', payload: { mountId: 'mount-1' } },
      {
        timeoutMs: 1000,
        fetch: answering({
          code: 'worker.unavailable',
          debugMessage: 'TypeError: fetch failed',
          details,
        }),
        errorTargets,
      },
    ).catch(caught => caught as CliError)
    expect(error).toMatchObject({
      code: 'worker.unavailable',
      exitCode: 1,
      message:
        'The other Worker was asked and gave no answer: it is not known whether the change was made.',
      hint: COMMAND_OUTCOME_UNKNOWN_HINT,
      details: { ...details, mountId: 'mount-1' },
      next: undefined,
    })
    expect(outcomeUnknown(error)).toBe(true)
  })

  it('keeps the sentence of an error that has its own', async () => {
    const error = await send(
      'command',
      answering({
        code: 'terminal.kill_failed',
        debugMessage: 'It may still be running.',
        details,
      }),
    )
    expect(error).toMatchObject({
      message: 'It may still be running.',
      hint: COMMAND_OUTCOME_UNKNOWN_HINT,
    })
  })

  it('names the target of an error that is an answer', async () => {
    const error = await invoke(
      connection,
      { kind: 'command', id: 'node.create', payload: { mountId: 'mount-1' } },
      { timeoutMs: 1000, fetch: answering({ code: 'worker.unavailable' }), errorTargets },
    ).catch(caught => caught as CliError)
    expect(error).toMatchObject({
      message: 'Worker for mount "mount-1" is unavailable',
      next: ['opencove endpoint list'],
    })
    expect(outcomeUnknown(error)).toBe(false)
  })
})

describe('no marker where nothing is ambiguous', () => {
  it('a refused connection sent nothing: the endpoint hint, no marker', async () => {
    const error = await send('command', failing({ code: 'ECONNREFUSED' }))
    expect(error).toMatchObject({
      code: 'context.unreachable',
      hint: 'Check the endpoint URL and ensure the OpenCove app or worker is running.',
      details: { endpoint: 'http://fixture' },
    })
    expect(error.details).not.toHaveProperty('outcome')
    expect(outcomeUnknown(error)).toBe(false)
  })

  it('an interrupt before the command was sent, or during a query, sent nothing to apply', async () => {
    const stopped = new AbortController()
    stopped.abort()
    const never = vi.fn() as unknown as typeof globalThis.fetch
    const before = await invoke(connection, request('command'), {
      timeoutMs: 1000,
      fetch: never,
      signal: stopped.signal,
    }).catch(caught => caught as CliError)
    expect(before).toMatchObject({ code: 'cli.interrupted', exitCode: 130 })
    expect(never).not.toHaveBeenCalled()
    expect(outcomeUnknown(before)).toBe(false)

    const stop = new AbortController()
    const reading = vi.fn(async (_url: unknown, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        stop.abort()
      })
    }) as unknown as typeof globalThis.fetch
    const query = await invoke(connection, request('query'), {
      timeoutMs: 1000,
      fetch: reading,
      signal: stop.signal,
    }).catch(caught => caught as CliError)
    expect(query).toMatchObject({ code: 'cli.interrupted', exitCode: 130 })
    expect(outcomeUnknown(query)).toBe(false)
  })

  it('a query is unchanged: a timeout is a read timeout, a reset is unreachable', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(
      async (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          }),
        ),
    ) as unknown as typeof globalThis.fetch
    const pending = send('query', fetch, 10)
    await vi.advanceTimersByTimeAsync(10)
    const timeout = await pending
    expect(timeout).toMatchObject({
      code: 'transport.timeout',
      details: { reason: 'read_timeout' },
    })
    expect(timeout.hint).toBeUndefined()
    vi.useRealTimers()
    const reset = await send('query', failing({ code: 'ECONNRESET' }))
    expect(reset.details).toEqual({ endpoint: 'http://fixture' })
    expect(reset.hint).toBe(
      'Check the endpoint URL and ensure the OpenCove app or worker is running.',
    )
    const invalid = await send(
      'query',
      vi.fn(async () => new Response('{}')) as unknown as typeof globalThis.fetch,
    )
    expect(invalid.code).toBe('transport.invalid_response')
    expect(invalid.details).toBeUndefined()
    for (const error of [timeout, reset, invalid]) {
      expect(outcomeUnknown(error)).toBe(false)
    }
  })

  it('a Worker refusal of a command is an answer: no marker', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            __opencoveControlEnvelope: true,
            ok: false,
            error: { code: 'node.not_found', debugMessage: 'Node not found.' },
          }),
          { status: 404 },
        ),
    ) as unknown as typeof globalThis.fetch
    const error = await send('command', fetch)
    expect(error.code).toBe('node.not_found')
    expect(outcomeUnknown(error)).toBe(false)
  })

  it('the prompt marker counts as an unknown outcome too', () => {
    expect(
      outcomeUnknown(
        new CliError('transport.timeout', 124, 'x', undefined, { deliveryOutcome: 'unknown' }),
      ),
    ).toBe(true)
    expect(outcomeUnknown(new Error('x'))).toBe(false)
  })
})
