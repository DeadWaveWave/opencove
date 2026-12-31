// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import {
  classifyPublicationFailure,
  configurePublicationRetryEnvForTests,
  nextPublicationRetry,
  type PublicationRetryState,
  type RetryableWriteFailure,
} from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/publicationRetry'
import {
  getPendingPublication,
  persistenceScope,
  setPublicationConnectionError,
} from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/publicationState'
import {
  flushScheduledPersistedStateWriteAsync,
  schedulePersistedStateWrite,
} from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/schedule'
import { fixture } from '../../support/convergence/fixture'
import {
  markPersistedStateAsSynced,
  writeSharedPersistedState,
} from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/sharedPublication'
import { toPersistedState } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/toPersistedState'

type Failure = RetryableWriteFailure
const conflict: Failure = {
  ok: false,
  reason: 'conflict',
  outcome: 'rejected',
  error: { code: 'persistence.invalid_state' },
}
const io: Failure = {
  ok: false,
  reason: 'io',
  outcome: 'notSubmitted',
  error: { code: 'persistence.io_failed' },
}
const validation: Failure = {
  ok: false,
  reason: 'io',
  outcome: 'rejected',
  error: { code: 'persistence.invalid_state', debugMessage: 'bad' },
}

let now = 0
let random = 0.5
beforeEach(() => {
  now = 1_000_000
  random = 0.5
  configurePublicationRetryEnvForTests({ now: () => now, random: () => random })
})
afterEach(() => {
  configurePublicationRetryEnvForTests(null)
})

function backoff(state: PublicationRetryState | null) {
  expect(state?.status).toBe('backoff')
  return state as Extract<PublicationRetryState, { status: 'backoff' }>
}
const delayOf = (state: PublicationRetryState | null) => backoff(state).dueAt - now

describe('publication failure classification', () => {
  it('classifies conflict, retryable I/O, validation and unknown outcomes', () => {
    expect(classifyPublicationFailure(conflict)).toEqual({ kind: 'backoff', cause: 'conflict' })
    expect(classifyPublicationFailure(io)).toEqual({ kind: 'backoff', cause: 'io' })
    expect(
      classifyPublicationFailure({
        ok: false,
        reason: 'unavailable',
        error: { code: 'persistence.unavailable' },
      }),
    ).toEqual({ kind: 'backoff', cause: 'io' })
    expect(
      classifyPublicationFailure({
        ok: false,
        reason: 'quota',
        outcome: 'rejected',
        error: { code: 'persistence.quota_exceeded' },
      }),
    ).toEqual({ kind: 'backoff', cause: 'io' })
    expect(classifyPublicationFailure(validation)).toEqual({
      kind: 'rebase',
      code: 'persistence.invalid_state',
    })
    // Not submitted is always retryable I/O, whatever the reason; any other rejection rebases.
    expect(
      classifyPublicationFailure({ ...io, reason: 'payload_too_large', outcome: 'notSubmitted' }),
    ).toEqual({ kind: 'backoff', cause: 'io' })
    expect(
      classifyPublicationFailure({ ...io, reason: 'payload_too_large', outcome: 'rejected' }),
    ).toEqual({ kind: 'rebase', code: 'persistence.io_failed' })
  })
})

describe('publication retry backoff', () => {
  it('starts a conflict at 250 ms and doubles up to the 5 s cap', () => {
    random = 0.5 // zero jitter
    let state: PublicationRetryState | null = null
    const delays: number[] = []
    for (let i = 0; i < 7; i++) {
      state = nextPublicationRetry(state ?? undefined, conflict, 'raw')
      delays.push(delayOf(state))
    }
    expect(delays).toEqual([250, 500, 1000, 2000, 4000, 5000, 5000])
    expect(backoff(state).atCap).toBe(true)
  })

  it('shows a conflict as capped only once the cap is reached', () => {
    let state: PublicationRetryState | null = null
    const capped: boolean[] = []
    for (let i = 0; i < 6; i++) {
      state = nextPublicationRetry(state ?? undefined, conflict, 'raw')
      capped.push(backoff(state).atCap)
    }
    expect(capped).toEqual([false, false, false, false, false, true])
  })

  it('starts retryable I/O at 1 s and doubles up to the 30 s cap', () => {
    let state: PublicationRetryState | null = null
    const delays: number[] = []
    for (let i = 0; i < 8; i++) {
      state = nextPublicationRetry(state ?? undefined, io, 'raw')
      delays.push(delayOf(state))
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000])
  })

  it('keeps jitter within plus or minus 20 percent, including at the cap', () => {
    random = 0
    expect(delayOf(nextPublicationRetry(undefined, io, 'raw'))).toBe(800)
    random = 0.999999
    expect(delayOf(nextPublicationRetry(undefined, io, 'raw'))).toBeCloseTo(1200, 0)
    let state: PublicationRetryState | null = null
    for (let i = 0; i < 10; i++) {
      state = nextPublicationRetry(state ?? undefined, io, 'raw')
    }
    expect(delayOf(state)).toBeLessThanOrEqual(36_000)
    random = 0
    for (let i = 0; i < 10; i++) {
      state = nextPublicationRetry(state ?? undefined, io, 'raw')
    }
    expect(delayOf(state)).toBe(24_000)
  })

  it('restarts the backoff when the failure cause changes or after a success', () => {
    random = 0.5
    let state = nextPublicationRetry(undefined, io, 'raw')
    state = nextPublicationRetry(state ?? undefined, io, 'raw')
    expect(delayOf(state)).toBe(2000)
    expect(delayOf(nextPublicationRetry(state ?? undefined, conflict, 'raw'))).toBe(250)
  })
})

describe('publication stall rule', () => {
  it('retries a validation failure once after a rebase, then stalls on the same candidate', () => {
    const first = nextPublicationRetry(undefined, validation, 'candidate-1')
    expect(first).toMatchObject({ status: 'rebase', code: 'persistence.invalid_state' })
    const second = nextPublicationRetry(first ?? undefined, validation, 'candidate-1')
    expect(second).toMatchObject({ status: 'stalled', candidateRaw: 'candidate-1' })
  })

  it('allows a changed candidate one more rebase attempt before it stalls', () => {
    const first = nextPublicationRetry(undefined, validation, 'candidate-1')
    expect(nextPublicationRetry(first, validation, 'candidate-2').status).toBe('rebase')
  })

  it('gives a stalled publication exactly one attempt per changed candidate', () => {
    const first = nextPublicationRetry(undefined, validation, 'candidate-1')
    const stalled = nextPublicationRetry(first, validation, 'candidate-1')
    expect(stalled.status).toBe('stalled')
    // The changed candidate was attempted once and failed again: stalled again, with the new one.
    expect(nextPublicationRetry(stalled, validation, 'candidate-2')).toMatchObject({
      status: 'stalled',
      candidateRaw: 'candidate-2',
    })
  })

  it('leaves a stall when the failure is a different code', () => {
    const stalled = nextPublicationRetry(
      nextPublicationRetry(undefined, validation, 'c'),
      validation,
      'c',
    )
    const other = { ...validation, error: { code: 'persistence.invalid_node_id' } } as Failure
    expect(nextPublicationRetry(stalled, other, 'c').status).toBe('rebase')
  })

  it('does not stall on a different failure code', () => {
    const first = nextPublicationRetry(undefined, validation, 'c')
    const other = {
      ...validation,
      error: { code: 'persistence.invalid_node_id' },
    } as Failure
    expect(nextPublicationRetry(first ?? undefined, other, 'c')?.status).toBe('rebase')
  })
})

describe('publication retry timer', () => {
  const draft = () => toPersistedState([], 'workspace-1', DEFAULT_AGENT_SETTINGS)
  let revision = 1
  function installStore(writeAppState: ReturnType<typeof vi.fn>) {
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      value: {
        persistence: {
          readAppState: async () => ({ revision, state: draft(), recovery: null }),
          writeAppState,
        },
      },
    })
    persistenceScope()
  }
  const originalApi = window.opencoveApi
  beforeEach(() => {
    vi.useFakeTimers()
    configurePublicationRetryEnvForTests({
      now: () => Date.now(),
      random: () => 0.5,
    })
  })
  afterEach(async () => {
    await flushScheduledPersistedStateWriteAsync()
    Object.defineProperty(window, 'opencoveApi', { configurable: true, value: originalApi })
    persistenceScope()
    vi.useRealTimers()
  })

  it('arms no timer while nothing is pending, and one backoff timer after a failed save', async () => {
    revision = 1
    const write = vi.fn(async () => ({
      ok: true as const,
      level: 'full' as const,
      bytes: 1,
      revision: ++revision,
    }))
    installStore(write)
    schedulePersistedStateWrite(draft, { delayMs: 0 })
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(0)
    expect(getPendingPublication()).toBeNull()

    write.mockResolvedValueOnce({
      ok: false,
      reason: 'io',
      outcome: 'notSubmitted',
      error: { code: 'persistence.io_failed' },
    } as never)
    schedulePersistedStateWrite(
      () => ({ ...draft(), settings: { ...DEFAULT_AGENT_SETTINGS, uiFontSize: 20 } }),
      {
        delayMs: 0,
      },
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(getPendingPublication()?.retry).toMatchObject({ status: 'backoff', cause: 'io' })
    expect(vi.getTimerCount()).toBe(1)

    // The retry fires after the first backoff step and succeeds: nothing is left pending.
    await vi.advanceTimersByTimeAsync(1000)
    expect(write).toHaveBeenCalledTimes(3)
    expect(getPendingPublication()?.retry).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('starts again at attempt 1 after a retry succeeded', async () => {
    revision = 1
    const ioFailure = {
      ok: false as const,
      reason: 'io' as const,
      outcome: 'notSubmitted' as const,
      error: { code: 'persistence.io_failed' as const },
    }
    const write = vi.fn(async () => ({
      ok: true as const,
      level: 'full' as const,
      bytes: 1,
      revision: ++revision,
    }))
    installStore(write)
    schedulePersistedStateWrite(draft, { delayMs: 0 })
    await vi.advanceTimersByTimeAsync(0)
    const change = (size: number) => () => ({
      ...draft(),
      settings: { ...DEFAULT_AGENT_SETTINGS, uiFontSize: size },
    })
    // Two failures in a row: the backoff doubles (1 s, then 2 s).
    write.mockResolvedValueOnce(ioFailure as never).mockResolvedValueOnce(ioFailure as never)
    schedulePersistedStateWrite(change(20), { delayMs: 0 })
    await vi.advanceTimersByTimeAsync(0)
    expect(getPendingPublication()?.retry).toMatchObject({ status: 'backoff', attempt: 1 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(getPendingPublication()?.retry).toMatchObject({ status: 'backoff', attempt: 2 })
    // The next retry succeeds and settles the pending.
    await vi.advanceTimersByTimeAsync(2000)
    expect(getPendingPublication()?.retry).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)

    write.mockResolvedValueOnce(ioFailure as never)
    schedulePersistedStateWrite(change(21), { delayMs: 0 })
    await vi.advanceTimersByTimeAsync(0)
    const retry = getPendingPublication()?.retry
    expect(retry).toMatchObject({ status: 'backoff', attempt: 1 })
    expect((retry as { dueAt: number }).dueAt - Date.now()).toBe(1000)
  })

  it.each([
    [
      'payload_too_large that was not submitted',
      {
        ok: false,
        reason: 'payload_too_large',
        outcome: 'notSubmitted',
        error: { code: 'persistence.payload_too_large' },
      },
      'backoff',
    ],
    [
      'a legacy unknown reason without an outcome',
      { ok: false, reason: 'unknown', error: { code: 'persistence.invalid_state' } },
      'rebase',
    ],
  ])(
    'records a retry pending for %s (no failure leaves an edit unowned)',
    async (_name, failure, status) => {
      const base = fixture(false)
      const write = vi.fn(async () => failure as never)
      Object.defineProperty(window, 'opencoveApi', {
        configurable: true,
        value: {
          persistence: {
            readAppState: async () => ({ revision: 1, state: base, recovery: null }),
            writeAppState: write,
          },
        },
      })
      persistenceScope()
      markPersistedStateAsSynced(base, 1)
      await writeSharedPersistedState({
        ...base,
        settings: { ...DEFAULT_AGENT_SETTINGS, uiFontSize: 20 },
      })
      expect(getPendingPublication()?.retry?.status).toBe(status)
    },
  )

  it('stalls on the full candidate even when the last variant is the one that failed', async () => {
    const base = fixture(false)
    const candidate = {
      ...base,
      settings: { ...DEFAULT_AGENT_SETTINGS, uiFontSize: 20 },
    }
    const reject = (reason: 'quota' | 'payload_too_large', code: string) =>
      ({
        ok: false as const,
        reason,
        outcome: 'rejected' as const,
        error: { code },
      }) as never
    const write = vi.fn()
    // Every publication tries the full, no-scrollback and settings-only variants in turn.
    for (let publication = 0; publication < 2; publication++) {
      write
        .mockResolvedValueOnce(reject('quota', 'persistence.quota_exceeded'))
        .mockResolvedValueOnce(reject('quota', 'persistence.quota_exceeded'))
        .mockResolvedValueOnce(reject('payload_too_large', 'persistence.payload_too_large'))
    }
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      value: {
        persistence: {
          readAppState: async () => ({ revision: 1, state: base, recovery: null }),
          writeAppState: write,
        },
      },
    })
    persistenceScope()
    markPersistedStateAsSynced(base, 1)

    await writeSharedPersistedState(candidate)
    expect(write).toHaveBeenCalledTimes(3)
    expect(getPendingPublication()?.retry?.status).toBe('rebase')
    await writeSharedPersistedState(candidate)
    expect(write).toHaveBeenCalledTimes(6)
    expect(getPendingPublication()?.retry?.status).toBe('stalled')
    // Unchanged state: the stall short-circuits, no write is issued.
    expect(await writeSharedPersistedState(candidate)).toMatchObject({ ok: false })
    expect(write).toHaveBeenCalledTimes(6)
  })

  it('arms no timer while the connection is refused, and keeps the edit pending', async () => {
    const write = vi.fn(async () => io)
    installStore(write)
    const change = { ...draft(), settings: { ...DEFAULT_AGENT_SETTINGS, uiFontSize: 20 } }
    const produce = vi.fn(() => change)
    schedulePersistedStateWrite(produce, { delayMs: 0 })
    await vi.advanceTimersByTimeAsync(0)
    expect(getPendingPublication()?.retry).toMatchObject({ status: 'backoff', cause: 'io' })

    setPublicationConnectionError({ code: 'persistence.saved_by_newer_version' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(write).toHaveBeenCalledTimes(1)
    // The backoff that was already armed ran out once; nothing asks again after it.
    expect(produce).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    expect(getPendingPublication()?.retry).toMatchObject({ status: 'backoff', cause: 'io' })
  })

  it('does not fire a retry for a pending of a replaced persistence scope', async () => {
    const write = vi.fn(async () => ({
      ok: false as const,
      reason: 'io' as const,
      outcome: 'notSubmitted' as const,
      error: { code: 'persistence.io_failed' as const },
    }))
    installStore(write)
    schedulePersistedStateWrite(
      () => ({ ...draft(), settings: { ...DEFAULT_AGENT_SETTINGS, uiFontSize: 20 } }),
      {
        delayMs: 0,
      },
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(write).toHaveBeenCalledTimes(1)
    const replacement = vi.fn()
    installStore(replacement)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(write).toHaveBeenCalledTimes(1)
    expect(replacement).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
