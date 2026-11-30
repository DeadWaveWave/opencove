import { describe, expect, it, vi } from 'vitest'
import type { WorkerOwnerLock } from '../../../src/platform/process/workerOwnerLock'
import { withProfileOwnerLock } from '../../../src/app/main/worker/profileOwnerGate'

function createLockHarness(initiallyBusy = false) {
  const state = { holders: 0, maxHolders: 0, acquisitions: 0, releases: 0, busy: initiallyBusy }
  const acquire = vi.fn((): WorkerOwnerLock => {
    state.acquisitions += 1
    if (state.busy || state.holders > 0) {
      return { status: 'busy' }
    }
    state.holders += 1
    state.maxHolders = Math.max(state.maxHolders, state.holders)
    return {
      status: 'acquired',
      release: () => {
        state.holders -= 1
        state.releases += 1
      },
    }
  })
  return { state, acquire }
}

function deferred() {
  let resolvePromise!: () => void
  const promise = new Promise<void>(resolve => {
    resolvePromise = resolve
  })
  return { promise, resolve: resolvePromise }
}

describe('withProfileOwnerLock', () => {
  it('runs two concurrent calls on one profile strictly one after the other', async () => {
    const { state, acquire } = createLockHarness()
    const events: string[] = []
    const gate = deferred()

    const first = withProfileOwnerLock(
      '/profile-a',
      async () => {
        events.push('first:start')
        await gate.promise
        events.push('first:end')
        return 1
      },
      { acquire },
    )
    const second = withProfileOwnerLock(
      '/profile-a',
      async () => {
        events.push('second:start')
        return 2
      },
      { acquire },
    )

    await new Promise(resolve => setTimeout(resolve, 20))
    expect(events).toEqual(['first:start'])
    expect(acquire).toHaveBeenCalledTimes(1)

    gate.resolve()
    expect(await first).toEqual({ status: 'acquired', value: 1 })
    expect(await second).toEqual({ status: 'acquired', value: 2 })
    expect(events).toEqual(['first:start', 'first:end', 'second:start'])
    expect(state.maxHolders).toBe(1)
    expect(state.releases).toBe(2)
  })

  it('releases the lock when the operation throws and lets the next call acquire', async () => {
    const { state, acquire } = createLockHarness()

    await expect(
      withProfileOwnerLock(
        '/profile-b',
        async () => {
          throw new Error('operation failed')
        },
        { acquire },
      ),
    ).rejects.toThrow('operation failed')
    expect(state.holders).toBe(0)
    expect(state.releases).toBe(1)

    await expect(
      withProfileOwnerLock('/profile-b', async () => 'next', { acquire }),
    ).resolves.toEqual({ status: 'acquired', value: 'next' })
  })

  it('returns busy at once, without running the operation, waiting or polling', async () => {
    vi.useFakeTimers()
    try {
      const { acquire } = createLockHarness(true)
      const operation = vi.fn(async () => 'never')

      const result = await withProfileOwnerLock('/profile-c', operation, { acquire })

      expect(result).toEqual({ status: 'busy' })
      expect(operation).not.toHaveBeenCalled()
      expect(acquire).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the chain alive when an acquire throws', async () => {
    const { acquire } = createLockHarness()
    const failing = vi.fn((): WorkerOwnerLock => {
      throw new Error('cannot open lock file')
    })

    await expect(
      withProfileOwnerLock('/profile-d', async () => 'x', { acquire: failing }),
    ).rejects.toThrow('cannot open lock file')
    await expect(withProfileOwnerLock('/profile-d', async () => 'y', { acquire })).resolves.toEqual(
      {
        status: 'acquired',
        value: 'y',
      },
    )
  })

  it('does not serialize different profiles against each other', async () => {
    const first = createLockHarness()
    const second = createLockHarness()
    const gate = deferred()
    const events: string[] = []

    const held = withProfileOwnerLock(
      '/profile-e1',
      async () => {
        await gate.promise
      },
      { acquire: first.acquire },
    )
    await withProfileOwnerLock(
      '/profile-e2',
      async () => {
        events.push('other profile ran')
      },
      { acquire: second.acquire },
    )

    expect(events).toEqual(['other profile ran'])
    gate.resolve()
    await held
  })

  it('treats equivalent spellings of one profile path as one profile', async () => {
    const { state, acquire } = createLockHarness()
    const gate = deferred()

    const first = withProfileOwnerLock('/profile-f/data', () => gate.promise, { acquire })
    const second = withProfileOwnerLock('/profile-f/other/../data/', async () => undefined, {
      acquire,
    })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(acquire).toHaveBeenCalledTimes(1)

    gate.resolve()
    await Promise.all([first, second])
    expect(state.maxHolders).toBe(1)
    expect(state.acquisitions).toBe(2)
  })
})

describe('withProfileOwnerLock bookkeeping', () => {
  it('drops a profile from its chain map once its calls have settled', async () => {
    const added: unknown[] = []
    const removed: unknown[] = []
    const originalSet = Map.prototype.set
    const originalDelete = Map.prototype.delete
    const setSpy = vi.spyOn(Map.prototype, 'set').mockImplementation(function (
      this: Map<unknown, unknown>,
      key,
      value,
    ) {
      if (typeof key === 'string' && key.endsWith('profile-g')) {
        added.push(key)
      }
      return originalSet.call(this, key, value)
    })
    const deleteSpy = vi.spyOn(Map.prototype, 'delete').mockImplementation(function (
      this: Map<unknown, unknown>,
      key,
    ) {
      if (typeof key === 'string' && key.endsWith('profile-g')) {
        removed.push(key)
      }
      return originalDelete.call(this, key)
    })
    try {
      const { acquire } = createLockHarness()
      await Promise.all([
        withProfileOwnerLock('/profile-g', async () => 1, { acquire }),
        withProfileOwnerLock('/profile-g', async () => 2, { acquire }),
      ])
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(added).toHaveLength(2)
      expect(removed).toHaveLength(1)
      expect(removed[0]).toBe(added[1])
    } finally {
      setSpy.mockRestore()
      deleteSpy.mockRestore()
    }
  })
})
