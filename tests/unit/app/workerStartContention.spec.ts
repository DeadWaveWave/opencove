import { describe, expect, it, vi } from 'vitest'
import {
  settleStartContention,
  startContentionWaitMs,
  type StartContentionDeps,
} from '../../../src/app/worker/startContention'

type Winner = Awaited<ReturnType<StartContentionDeps['inspectWinner']>>
const info = { hostname: '127.0.0.1', port: 1, token: 't', pid: 9 } as never

/** A clock that only moves when the code under test sleeps; `maxSleeps` stops a runaway wait. */
function harness(options: {
  winner: (poll: number) => Winner
  lock?: (poll: number) => 'existing' | 'acquired'
  maxSleeps?: number
}) {
  let now = 0
  let polls = 0
  let sleeps = 0
  const lock = { release: async () => undefined }
  const deps: StartContentionDeps = {
    tryAcquire: vi.fn(async () =>
      (options.lock?.(polls) ?? 'existing') === 'acquired'
        ? { status: 'acquired' as const, release: lock.release }
        : { status: 'existing' as const, existingPid: 9 },
    ),
    inspectWinner: vi.fn(async () => options.winner(polls++)),
    now: () => now,
    sleep: async ms => {
      sleeps += 1
      if (sleeps > (options.maxSleeps ?? 200)) {
        throw new Error('waited without a deadline')
      }
      now += ms
    },
  }
  return { deps, elapsed: () => now, sleeps: () => sleeps, lock }
}

describe('settleStartContention', () => {
  it('prints the winner once its connection is published within the wait', async () => {
    const h = harness({ winner: poll => (poll < 4 ? 'unpublished' : { reuse: info }) })
    await expect(settleStartContention(h.deps)).resolves.toEqual({ status: 'reuse', info })
    expect(h.elapsed()).toBeGreaterThan(0)
    expect(h.elapsed()).toBeLessThan(3_000)
  })

  it('takes the lock when the winner frees it within the wait', async () => {
    const h = harness({
      winner: () => 'unpublished',
      lock: poll => (poll < 3 ? 'existing' : 'acquired'),
    })
    const outcome = await settleStartContention(h.deps)
    expect(outcome.status).toBe('acquired')
    expect(h.elapsed()).toBeLessThan(3_000)
  })

  it('refuses after about three seconds when the winner never publishes and never frees the lock', async () => {
    const h = harness({ winner: () => 'unpublished' })
    await expect(settleStartContention(h.deps)).resolves.toEqual({ status: 'refused' })
    expect(h.elapsed()).toBeGreaterThanOrEqual(3_000)
    expect(h.elapsed()).toBeLessThanOrEqual(3_200)
  })

  it('refuses after the wait when the winner published a connection that is never reachable', async () => {
    const h = harness({ winner: () => 'unreachable' })
    await expect(settleStartContention(h.deps)).resolves.toEqual({ status: 'refused' })
    expect(h.elapsed()).toBeGreaterThanOrEqual(3_000)
  })

  it('refuses at once when the winner can never be reused', async () => {
    const h = harness({ winner: () => 'incompatible' })
    await expect(settleStartContention(h.deps)).resolves.toEqual({ status: 'refused' })
    expect(h.sleeps()).toBe(0)
  })

  it('refuses a starting winner at once when told not to wait, but still reuses a published one', async () => {
    const starting = harness({ winner: () => 'unpublished' })
    await expect(settleStartContention({ ...starting.deps, waitMs: 0 })).resolves.toEqual({
      status: 'refused',
    })
    expect(starting.sleeps()).toBe(0)
    const published = harness({ winner: () => ({ reuse: info }) })
    await expect(settleStartContention({ ...published.deps, waitMs: 0 })).resolves.toEqual({
      status: 'reuse',
      info,
    })
  })

  it('prefers a lock that is free over inspecting the winner', async () => {
    const h = harness({ winner: () => ({ reuse: info }), lock: () => 'acquired' })
    const outcome = await settleStartContention(h.deps)
    expect(outcome.status).toBe('acquired')
  })
})

describe('startContentionWaitMs', () => {
  it('lets only the CLI wait for a starting winner', () => {
    expect(startContentionWaitMs('cli')).toBe(3_000)
    expect(startContentionWaitMs('desktop')).toBe(0)
    expect(startContentionWaitMs('managed')).toBe(0)
  })
})
