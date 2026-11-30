import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  healthy: vi.fn(),
  version: vi.fn<() => string | null>(() => 'desktop-v2'),
  resolveInfo: vi.fn(),
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/mock/user-data', getAppPath: () => '/mock/app', isPackaged: false },
}))
vi.mock('../../../src/app/main/worker/localWorkerCompatibility', () => ({
  isReusableLocalWorkerConnection: mocks.healthy,
  resolveLocalWorkerReusePolicy: () => ({ canReuse: true }),
}))
vi.mock('../../../src/app/main/controlSurface/runtimeAppVersion', () => ({
  readRuntimeAppVersion: () => mocks.version(),
}))
vi.mock('../../../src/platform/process/workerOwnerLock', () => ({
  acquireWorkerOwnerLock: () => ({ status: 'acquired', release: () => {} }),
}))
vi.mock('../../../src/app/main/controlSurface/remote/resolveControlSurfaceConnectionInfo', () => ({
  resolveControlSurfaceConnectionInfoFromUserData: mocks.resolveInfo,
}))

import { getLocalWorkerStatus } from '../../../src/app/main/worker/localWorkerManager'

function connection(overrides: Record<string, unknown>) {
  return {
    version: 1,
    pid: 4242,
    hostname: '127.0.0.1',
    port: 4321,
    token: 'token',
    createdAt: '2026-01-01T00:00:00.000Z',
    appVersion: 'worker-v1',
    startedBy: 'cli',
    ...overrides,
  }
}

describe('local Worker version skew', () => {
  beforeEach(() => {
    mocks.healthy.mockReset().mockResolvedValue(true)
    mocks.resolveInfo.mockReset()
    mocks.version.mockReset().mockReturnValue('desktop-v2')
  })

  it('reports skew for a CLI-started Worker built from another version', async () => {
    mocks.resolveInfo.mockResolvedValue(connection({}))

    await expect(getLocalWorkerStatus()).resolves.toMatchObject({
      status: 'running',
      versionSkew: { workerAppVersion: 'worker-v1', desktopAppVersion: 'desktop-v2' },
    })
  })

  it('reports a CLI-started Worker that publishes no version as skewed', async () => {
    mocks.resolveInfo.mockResolvedValue(connection({ appVersion: null }))

    await expect(getLocalWorkerStatus()).resolves.toMatchObject({
      versionSkew: { workerAppVersion: null, desktopAppVersion: 'desktop-v2' },
    })
  })

  it.each([
    ['a Desktop-started Worker', { startedBy: 'desktop' }],
    ['a managed Worker', { startedBy: 'managed' }],
    ['a Worker of the same version', { appVersion: 'desktop-v2' }],
  ])('reports no skew for %s', async (_name, overrides) => {
    mocks.resolveInfo.mockResolvedValue(connection(overrides))

    const status = await getLocalWorkerStatus()
    expect(status.status).toBe('running')
    expect(status).not.toHaveProperty('versionSkew')
  })

  it('reports no skew when the Desktop version is unknown', async () => {
    mocks.version.mockReturnValue(null)
    mocks.resolveInfo.mockResolvedValue(connection({}))

    const status = await getLocalWorkerStatus()
    expect(status.status).toBe('running')
    expect(status).not.toHaveProperty('versionSkew')
  })

  it('reports no skew when no Worker runs', async () => {
    mocks.resolveInfo.mockResolvedValue(null)

    await expect(getLocalWorkerStatus()).resolves.toEqual({ status: 'stopped', connection: null })
  })
})
