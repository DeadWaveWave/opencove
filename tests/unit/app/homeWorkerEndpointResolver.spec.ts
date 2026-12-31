import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHomeWorkerEndpointResolver } from '../../../src/app/main/worker/homeWorkerEndpointResolver'
import { startWorkerOfVersion } from '../../support/workerOfVersion'
import { WORKER_CONTROL_SURFACE_CONNECTION_FILE } from '../../../src/shared/constants/controlSurface'
import type { HomeWorkerConfigDto } from '../../../src/shared/contracts/dto'

const LOCAL_CONFIG: HomeWorkerConfigDto = {
  version: 1,
  mode: 'local',
  remote: null,
  webUi: { enabled: false, port: null, exposeOnLan: false, passwordSet: false },
  updatedAt: null,
}

describe('home worker endpoint resolver', () => {
  let userDataDir: string | null = null

  afterEach(async () => {
    if (!userDataDir) {
      return
    }

    await rm(userDataDir, { recursive: true, force: true })
    userDataDir = null
  })

  async function createTempUserDataDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'opencove-test-home-worker-endpoint-'))
    userDataDir = dir
    return dir
  }

  async function writeWorkerConnection(
    dir: string,
    overrides?: Partial<Record<string, unknown>>,
  ): Promise<void> {
    await writeFile(
      resolve(dir, WORKER_CONTROL_SURFACE_CONNECTION_FILE),
      `${JSON.stringify({
        version: 1,
        pid: process.pid,
        hostname: '127.0.0.1',
        port: 4310,
        token: 'token-1',
        createdAt: new Date().toISOString(),
        appVersion: '0.7.0',
        ...overrides,
      })}\n`,
      'utf8',
    )
  }

  it('re-reads the local worker connection file on each resolve', async () => {
    const dir = await createTempUserDataDir()
    const isLocalEndpointAlive = vi.fn(async () => true)
    const recoverLocalEndpoint = vi.fn(async () => null)
    const resolver = createHomeWorkerEndpointResolver({
      userDataPath: dir,
      config: LOCAL_CONFIG,
      effectiveMode: 'local',
      isLocalEndpointAlive,
      recoverLocalEndpoint,
    })

    await writeWorkerConnection(dir)
    await expect(resolver()).resolves.toEqual({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    })

    await writeWorkerConnection(dir, { port: 56277, token: 'token-2' })
    await expect(resolver()).resolves.toEqual({
      hostname: '127.0.0.1',
      port: 56277,
      token: 'token-2',
    })
    expect(isLocalEndpointAlive).toHaveBeenCalledWith({
      hostname: '127.0.0.1',
      port: 56277,
      token: 'token-2',
    })
    expect(recoverLocalEndpoint).not.toHaveBeenCalled()
  })

  it('keeps using the startup endpoint until the local worker connection file appears', async () => {
    const dir = await createTempUserDataDir()
    const isLocalEndpointAlive = vi.fn(async () => true)
    const resolver = createHomeWorkerEndpointResolver({
      userDataPath: dir,
      config: LOCAL_CONFIG,
      effectiveMode: 'local',
      initialEndpoint: {
        hostname: '127.0.0.1',
        port: 4311,
        token: 'startup-token',
      },
      isLocalEndpointAlive,
    })

    await expect(resolver()).resolves.toEqual({
      hostname: '127.0.0.1',
      port: 4311,
      token: 'startup-token',
    })
    expect(isLocalEndpointAlive).toHaveBeenCalledWith({
      hostname: '127.0.0.1',
      port: 4311,
      token: 'startup-token',
    })

    await writeWorkerConnection(dir, { port: 56278, token: 'file-token' })
    await expect(resolver()).resolves.toEqual({
      hostname: '127.0.0.1',
      port: 56278,
      token: 'file-token',
    })
  })

  it('reuses a recently healthy local endpoint without pinging on every resolve', async () => {
    const dir = await createTempUserDataDir()
    await writeWorkerConnection(dir)
    let currentTimeMs = 1_000
    const isLocalEndpointAlive = vi.fn(async () => true)
    const recoverLocalEndpoint = vi.fn(async () => null)
    const resolver = createHomeWorkerEndpointResolver({
      userDataPath: dir,
      config: LOCAL_CONFIG,
      effectiveMode: 'local',
      isLocalEndpointAlive,
      recoverLocalEndpoint,
      localEndpointHealthCheckTtlMs: 5_000,
      now: () => currentTimeMs,
    })

    await expect(resolver()).resolves.toEqual({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    })
    currentTimeMs += 100
    await expect(resolver()).resolves.toEqual({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    })
    currentTimeMs += 5_000
    await expect(resolver()).resolves.toEqual({
      hostname: '127.0.0.1',
      port: 4310,
      token: 'token-1',
    })

    expect(isLocalEndpointAlive).toHaveBeenCalledTimes(2)
    expect(recoverLocalEndpoint).not.toHaveBeenCalled()
  })

  it('recovers local worker instead of returning a stale startup endpoint', async () => {
    const dir = await createTempUserDataDir()
    const recoverLocalEndpoint = vi.fn(async () => ({
      hostname: '127.0.0.1',
      port: 56279,
      token: 'recovered-token',
    }))
    const resolver = createHomeWorkerEndpointResolver({
      userDataPath: dir,
      config: LOCAL_CONFIG,
      effectiveMode: 'local',
      initialEndpoint: {
        hostname: '127.0.0.1',
        port: 4311,
        token: 'startup-token',
      },
      isLocalEndpointAlive: vi.fn(async () => false),
      recoverLocalEndpoint,
    })

    await expect(resolver()).resolves.toEqual({
      hostname: '127.0.0.1',
      port: 56279,
      token: 'recovered-token',
    })
    expect(recoverLocalEndpoint).toHaveBeenCalledTimes(1)
  })

  it('recovers local worker instead of returning a stale connection file endpoint', async () => {
    const dir = await createTempUserDataDir()
    await writeWorkerConnection(dir, { port: 4312, token: 'stale-file-token' })
    const recoverLocalEndpoint = vi.fn(async () => ({
      hostname: '127.0.0.1',
      port: 56280,
      token: 'recovered-token',
    }))
    const isLocalEndpointAlive = vi.fn(async () => false)
    const resolver = createHomeWorkerEndpointResolver({
      userDataPath: dir,
      config: LOCAL_CONFIG,
      effectiveMode: 'local',
      isLocalEndpointAlive,
      recoverLocalEndpoint,
    })

    await expect(resolver()).resolves.toEqual({
      hostname: '127.0.0.1',
      port: 56280,
      token: 'recovered-token',
    })
    expect(isLocalEndpointAlive).toHaveBeenCalledWith({
      hostname: '127.0.0.1',
      port: 4312,
      token: 'stale-file-token',
    })
    expect(recoverLocalEndpoint).toHaveBeenCalledTimes(1)
  })

  it.each([['0.5.3'], [undefined]])(
    'refuses a running Worker that is too old and never replaces it (it reports %s)',
    async appVersion => {
      const dir = await createTempUserDataDir()
      await writeWorkerConnection(dir, { appVersion, startedBy: 'cli' })
      const recoverLocalEndpoint = vi.fn(async () => null)
      let alive = true
      const resolver = createHomeWorkerEndpointResolver({
        userDataPath: dir,
        config: LOCAL_CONFIG,
        effectiveMode: 'local',
        isLocalEndpointAlive: async () => alive,
        recoverLocalEndpoint,
      })

      // The second call must not find it healthy in the cache.
      for (let call = 0; call < 2; call += 1) {
        // eslint-disable-next-line no-await-in-loop -- one call after the other
        await expect(resolver()).rejects.toMatchObject({
          code: 'common.protocol_incompatible',
          details: { reason: 'worker_too_old', worker: null, workerVersion: appVersion ?? null },
        })
      }
      expect(recoverLocalEndpoint).not.toHaveBeenCalled()

      // A file left over from an old Worker that is gone refuses nothing.
      alive = false
      await resolver()
      expect(recoverLocalEndpoint).toHaveBeenCalledTimes(1)
    },
  )

  it('returns the saved endpoint for remote mode once its Worker is known to be supported', async () => {
    const dir = await createTempUserDataDir()
    const remote = await startWorkerOfVersion('0.5.3')
    try {
      const resolver = createHomeWorkerEndpointResolver({
        userDataPath: dir,
        config: { ...LOCAL_CONFIG, mode: 'remote', remote: remote.connection },
        effectiveMode: 'remote',
      })
      await expect(resolver()).rejects.toMatchObject({
        details: { reason: 'worker_too_old', workerVersion: '0.5.3' },
      })
      remote.worker.appVersion = '0.7.0'
      await expect(resolver()).resolves.toEqual(remote.connection)
    } finally {
      await remote.close()
    }
  })

  it('asks a remote Worker within the time of the caller', async () => {
    const remote = await startWorkerOfVersion('0.7.0')
    remote.worker.answers = false
    try {
      const resolver = createHomeWorkerEndpointResolver({
        userDataPath: await createTempUserDataDir(),
        config: { ...LOCAL_CONFIG, mode: 'remote', remote: remote.connection },
        effectiveMode: 'remote',
      })
      const outcome = await Promise.race([
        resolver({ timeoutMs: 50 }).catch((error: unknown) => error),
        new Promise(done => setTimeout(() => done('still waiting'), 2_000)),
      ])
      expect(outcome).toMatchObject({ code: 'worker.unavailable' })
    } finally {
      await remote.close()
    }
  })
})
