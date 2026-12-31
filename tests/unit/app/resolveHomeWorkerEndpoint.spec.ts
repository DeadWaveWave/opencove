import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppErrorDescriptor } from '../../../src/shared/errors/appError'

const mocks = vi.hoisted(() => ({
  getPath: vi.fn(() => '/mock/user-data'),
  ensureHomeWorkerConfig: vi.fn(),
  readHomeWorkerConfig: vi.fn(),
  startLocalWorker: vi.fn(),
  resolveControlSurfaceConnectionInfoFromUserData: vi.fn(),
}))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => mocks.getPath(name),
  },
}))

vi.mock('../../../src/contexts/settings/infrastructure/homeWorker/homeWorkerConfig', () => ({
  createDefaultHomeWorkerConfig: vi.fn(() => ({
    version: 1,
    mode: 'local',
    remote: null,
    webUi: {
      enabled: false,
      port: null,
      exposeOnLan: false,
      passwordSet: false,
    },
    updatedAt: null,
  })),
  ensureHomeWorkerConfig: (...args: unknown[]) => mocks.ensureHomeWorkerConfig(...args),
  readHomeWorkerConfig: (...args: unknown[]) => mocks.readHomeWorkerConfig(...args),
}))

vi.mock('../../../src/app/main/worker/profileOwnerGate', () => ({
  withProfileOwnerLock: async (_path: string, operation: () => Promise<unknown>) => ({
    status: 'acquired',
    value: await operation(),
  }),
}))

vi.mock('../../../src/app/main/worker/localWorkerManager', () => ({
  startLocalWorker: (...args: unknown[]) => mocks.startLocalWorker(...args),
}))

vi.mock('../../../src/app/main/controlSurface/remote/resolveControlSurfaceConnectionInfo', () => ({
  resolveControlSurfaceConnectionInfoFromUserData: (...args: unknown[]) =>
    mocks.resolveControlSurfaceConnectionInfoFromUserData(...args),
}))

describe('resolveHomeWorkerEndpoint', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
    mocks.getPath.mockReset()
    mocks.getPath.mockReturnValue('/mock/user-data')
    mocks.ensureHomeWorkerConfig.mockReset()
    mocks.readHomeWorkerConfig.mockReset()
    mocks.startLocalWorker.mockReset()
    mocks.resolveControlSurfaceConnectionInfoFromUserData.mockReset()
    mocks.resolveControlSurfaceConnectionInfoFromUserData.mockResolvedValue(null)
  })

  const localConfig = {
    version: 1,
    mode: 'local',
    remote: null,
    webUi: { enabled: false, port: null, exposeOnLan: false, passwordSet: false },
    updatedAt: null,
  }

  it('rejects with the reason when the local Worker does not start', async () => {
    mocks.ensureHomeWorkerConfig.mockResolvedValue(localConfig)
    const reason = new Error('worker crashed before ready')
    mocks.startLocalWorker.mockRejectedValue(reason)

    const { resolveHomeWorkerEndpoint } =
      await import('../../../src/app/main/worker/resolveHomeWorkerEndpoint')

    await expect(
      resolveHomeWorkerEndpoint({ allowConfig: true, allowStandaloneMode: false }),
    ).rejects.toBe(reason)
    expect(mocks.startLocalWorker).toHaveBeenCalledOnce()
  })

  it('goes on without a Worker where standalone mode is allowed', async () => {
    mocks.ensureHomeWorkerConfig.mockResolvedValue(localConfig)
    mocks.startLocalWorker.mockRejectedValue(new Error('worker crashed before ready'))

    const { resolveHomeWorkerEndpoint } =
      await import('../../../src/app/main/worker/resolveHomeWorkerEndpoint')

    const resolved = await resolveHomeWorkerEndpoint({
      allowConfig: true,
      allowStandaloneMode: true,
    })
    expect(resolved).toMatchObject({ effectiveMode: 'standalone', endpoint: null })
    expect(resolved.diagnostics).toEqual([
      'Failed to start local worker: Error: worker crashed before ready',
      'Home worker mode is local but worker did not start.',
    ])
  })

  describe('while another Worker owns the profile', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      mocks.ensureHomeWorkerConfig.mockResolvedValue(localConfig)
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    // `resetModules` gives the module under test an error class of its own: only the code is shared.
    const ownerUnreachable = (): Error =>
      Object.assign(
        new Error('owner'),
        createAppErrorDescriptor('worker.external_owner_unreachable'),
      )

    async function resolveWithTimers(): Promise<{ outcome: unknown; waitedMs: number }> {
      const { resolveHomeWorkerEndpoint } =
        await import('../../../src/app/main/worker/resolveHomeWorkerEndpoint')
      const startedAt = Date.now()
      let waitedMs = -1
      const outcome = resolveHomeWorkerEndpoint({ allowConfig: true, allowStandaloneMode: false })
        .catch((error: unknown) => error)
        .finally(() => {
          waitedMs = Date.now() - startedAt
        })
      await vi.advanceTimersByTimeAsync(20_000)
      return { outcome: await outcome, waitedMs }
    }

    it('waits for one that is leaving and then starts its own', async () => {
      mocks.startLocalWorker
        .mockRejectedValueOnce(ownerUnreachable())
        .mockRejectedValueOnce(ownerUnreachable())
        .mockResolvedValue({
          status: 'running',
          connection: { hostname: '127.0.0.1', port: 7070, token: 'own' },
        })
      const { outcome } = await resolveWithTimers()
      expect(outcome).toMatchObject({ endpoint: { port: 7070, token: 'own' } })
    })

    it('gives up after ten seconds', async () => {
      mocks.startLocalWorker.mockImplementation(async () => {
        throw ownerUnreachable()
      })
      const { outcome, waitedMs } = await resolveWithTimers()
      expect(outcome).toMatchObject({ code: 'worker.external_owner_unreachable' })
      expect(waitedMs).toBeGreaterThanOrEqual(10_000)
      expect(waitedMs).toBeLessThan(11_000)
    })

    // Its Desktop was killed and replaced by another version, it published only now, or it is too
    // busy for one health check: all three end by themselves.
    it('waits also for one whose connection cannot be used at first', async () => {
      mocks.resolveControlSurfaceConnectionInfoFromUserData.mockResolvedValue({
        hostname: '127.0.0.1',
        port: 6060,
        token: 'other',
      })
      mocks.startLocalWorker.mockRejectedValueOnce(ownerUnreachable()).mockResolvedValue({
        status: 'running',
        connection: { hostname: '127.0.0.1', port: 6060, token: 'other' },
      })
      const { outcome } = await resolveWithTimers()
      expect(outcome).toMatchObject({ endpoint: { port: 6060, token: 'other' } })
    })
  })

  it('starts a local worker when config is skipped but desktop still requires worker mode', async () => {
    mocks.startLocalWorker.mockResolvedValue({
      status: 'running',
      connection: {
        version: 1,
        pid: 321,
        hostname: '127.0.0.1',
        port: 7070,
        token: 'local-worker-token',
        createdAt: '2026-04-24T00:00:00.000Z',
      },
    })

    const { resolveHomeWorkerEndpoint } =
      await import('../../../src/app/main/worker/resolveHomeWorkerEndpoint')

    const resolved = await resolveHomeWorkerEndpoint({
      allowConfig: false,
      allowStandaloneMode: false,
    })

    expect(resolved.config.mode).toBe('local')
    expect(resolved.effectiveMode).toBe('local')
    expect(resolved.endpoint).toEqual({
      hostname: '127.0.0.1',
      port: 7070,
      token: 'local-worker-token',
    })
  })

  it('starts a local worker when worker-client mode is requested without an existing endpoint', async () => {
    vi.stubEnv('OPENCOVE_WORKER_CLIENT', '1')
    mocks.readHomeWorkerConfig.mockResolvedValue({
      version: 1,
      mode: 'local',
      remote: null,
      webUi: {
        enabled: false,
        port: null,
        exposeOnLan: false,
        passwordSet: false,
      },
      updatedAt: null,
    })
    mocks.startLocalWorker.mockResolvedValue({
      status: 'running',
      connection: {
        version: 1,
        pid: 123,
        hostname: '127.0.0.1',
        port: 6060,
        token: 'worker-token',
        createdAt: '2026-04-24T00:00:00.000Z',
      },
    })

    const { resolveHomeWorkerEndpoint } =
      await import('../../../src/app/main/worker/resolveHomeWorkerEndpoint')

    const resolved = await resolveHomeWorkerEndpoint({
      allowConfig: true,
      allowStandaloneMode: false,
    })

    expect(resolved.effectiveMode).toBe('local')
    expect(resolved.endpoint).toEqual({
      hostname: '127.0.0.1',
      port: 6060,
      token: 'worker-token',
    })
    expect(resolved.diagnostics).toEqual(
      expect.arrayContaining([
        'OPENCOVE_WORKER_CLIENT=1 but no worker control surface connection file was found.',
      ]),
    )
  })
})
