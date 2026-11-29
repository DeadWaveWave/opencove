import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  acquire: vi.fn(),
  release: vi.fn(),
  ensure: vi.fn(),
  read: vi.fn(),
}))

vi.mock('../../../src/platform/process/workerOwnerLock', () => ({
  acquireWorkerOwnerLock: mocks.acquire,
}))
vi.mock('../../../src/contexts/settings/infrastructure/homeWorker/homeWorkerConfig', () => ({
  ensureHomeWorkerConfig: mocks.ensure,
  readHomeWorkerConfig: mocks.read,
}))

import { ensureHomeWorkerConfigUnderOwnerLock } from '../../../src/app/main/worker/ensureHomeWorkerConfigUnderOwnerLock'

describe('first-run configuration creation runs under the profile owner lock', () => {
  beforeEach(() => {
    mocks.acquire.mockReset()
    mocks.release.mockReset()
    mocks.ensure.mockReset().mockResolvedValue({ mode: 'ensured' })
    mocks.read.mockReset().mockResolvedValue({ mode: 'read' })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('creates or repairs the file inside the lock when no Worker holds it, then releases', async () => {
    mocks.acquire.mockReturnValue({ status: 'acquired', release: mocks.release })
    mocks.ensure.mockImplementation(async () => {
      expect(mocks.release).not.toHaveBeenCalled()
      return { mode: 'ensured' }
    })

    await expect(ensureHomeWorkerConfigUnderOwnerLock('/profile-ensure', {})).resolves.toEqual({
      mode: 'ensured',
    })
    expect(mocks.read).not.toHaveBeenCalled()
    expect(mocks.release).toHaveBeenCalledOnce()
  })

  it('only reads, at once, when another process holds the lock: the Worker owns the file', async () => {
    vi.useFakeTimers()
    mocks.acquire.mockReturnValue({ status: 'busy' })

    await expect(ensureHomeWorkerConfigUnderOwnerLock('/profile-busy', {})).resolves.toEqual({
      mode: 'read',
    })
    expect(mocks.ensure).not.toHaveBeenCalled()
    expect(mocks.acquire).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
})
