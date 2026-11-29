import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  acquire: vi.fn(),
  setLocal: vi.fn(),
}))

vi.mock('../../../src/app/main/worker/localWorkerManager', () => ({
  resolveOwnedLocalWorkerConfigurationState: async () => ({ state: 'absent', connection: null }),
}))
vi.mock('../../../src/platform/process/workerOwnerLock', () => ({
  acquireWorkerOwnerLock: mocks.acquire,
}))
vi.mock(
  '../../../src/contexts/settings/infrastructure/homeWorker/homeWorkerConfigMutations',
  () => ({
    setHomeWorkerConfig: mocks.setLocal,
    setHomeWorkerWebUiSettings: mocks.setLocal,
    setHomeWorkerWebUiSecurity: mocks.setLocal,
  }),
)

import { createHomeWorkerConfigurationRouter } from '../../../src/app/main/worker/homeWorkerConfigurationRouter'

describe('Main never waits for the profile owner lock in the Settings path (D2)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.acquire.mockReset()
    mocks.setLocal.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns the refusal at once while a Worker holds the lock: one acquire, no timer, no write', async () => {
    mocks.acquire.mockReturnValue({ status: 'busy' })
    const router = createHomeWorkerConfigurationRouter({
      userDataPath: '/tmp/opencove-never-waits',
      configOptions: {},
      ensureMissingConfig: false,
    })

    // No timer is advanced: a deadline, a backoff or a poll would leave this pending forever.
    await expect(router.setConfig({ mode: 'local', remote: null })).rejects.toMatchObject({
      code: 'worker.unavailable',
    })

    expect(mocks.acquire).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    expect(mocks.setLocal).not.toHaveBeenCalled()
  })
})
