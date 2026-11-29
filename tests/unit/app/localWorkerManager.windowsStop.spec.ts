import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WORKER_PARENT_SHUTDOWN } from '../../../src/shared/runtime/workerParentShutdown'
import { LOCAL_WORKER_STOP_TIMEOUT_MS } from '../../../src/shared/runtime/controlSurfaceShutdown'

// The platform is injected, so this file runs on every OS: it pins the Windows stop and, on the
// same code path, that macOS and Linux still receive SIGTERM and spawn without an IPC channel.
const mocks = vi.hoisted(() => ({ directory: '', spawn: vi.fn(), healthy: vi.fn() }))
vi.mock('electron', () => ({
  app: { getPath: () => mocks.directory, getAppPath: () => mocks.directory, isPackaged: false },
}))
vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return { ...actual, spawn: mocks.spawn, default: { ...actual, spawn: mocks.spawn } }
})
vi.mock('../../../src/app/main/worker/localWorkerCompatibility', () => ({
  isReusableLocalWorkerConnection: mocks.healthy,
  resolveLocalWorkerReusePolicy: () => ({ canReuse: true }),
}))
vi.mock('../../../src/app/main/controlSurface/runtimeAppVersion', () => ({
  readRuntimeAppVersion: () => 'test-version',
}))
vi.mock('../../../src/platform/process/workerOwnerLock', () => ({
  acquireWorkerOwnerLock: () => ({ status: 'acquired', release: () => {} }),
}))
vi.mock('../../../src/app/main/controlSurface/remote/resolveControlSurfaceConnectionInfo', () => ({
  resolveControlSurfaceConnectionInfoFromUserData: async () => null,
}))

type Manager = typeof import('../../../src/app/main/worker/localWorkerManager')

type MockChild = EventEmitter & {
  pid: number
  stdout: PassThrough
  stderr: PassThrough
  killed: boolean
  connected: boolean
  exitCode: number | null
  signalCode: NodeJS.Signals | null
  send: ReturnType<typeof vi.fn>
  kill: ReturnType<typeof vi.fn>
}

function createMockChild(): MockChild {
  const child = Object.assign(new EventEmitter(), {
    pid: process.pid,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    killed: false,
    connected: true,
    exitCode: null as number | null,
    signalCode: null,
    send: vi.fn(() => true),
    kill: vi.fn(() => {
      child.exitCode = 0
      child.emit('exit', 0)
      return true
    }),
  }) as MockChild
  return child
}

function ready(child: MockChild): void {
  child.stdout.write(
    `${JSON.stringify({
      version: 1,
      pid: child.pid,
      hostname: '127.0.0.1',
      port: 4321,
      token: 'fixture-token',
      createdAt: new Date().toISOString(),
      appVersion: 'test-version',
      startedBy: 'desktop',
    })}\n`,
  )
}

const nativePlatform = process.platform
function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

describe('local worker manager stop, by platform', () => {
  let manager: Manager
  let stderrSpy: ReturnType<typeof vi.spyOn>

  async function startReadyChild(platform: NodeJS.Platform): Promise<MockChild> {
    setPlatform(platform)
    const child = createMockChild()
    mocks.spawn.mockImplementationOnce(() => {
      setTimeout(() => ready(child), 0)
      return child
    })
    await expect(manager.startLocalWorker()).resolves.toMatchObject({ status: 'running' })
    return child
  }

  beforeEach(async () => {
    vi.resetModules()
    manager = await import('../../../src/app/main/worker/localWorkerManager')
    mocks.directory = await mkdtemp(join(tmpdir(), 'opencove-windows-stop-'))
    await mkdir(join(mocks.directory, 'out', 'main'), { recursive: true })
    await writeFile(join(mocks.directory, 'out', 'main', 'worker.js'), '')
    stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    mocks.healthy.mockResolvedValue(true)
  })

  afterEach(async () => {
    vi.useRealTimers()
    setPlatform(nativePlatform)
    await manager.stopOwnedLocalWorker()
    stderrSpy.mockRestore()
    vi.clearAllMocks()
    mocks.spawn.mockReset()
    await rm(mocks.directory, { recursive: true, force: true })
    mocks.directory = ''
  })

  it('spawns with an IPC channel on win32 and without one elsewhere', async () => {
    for (const [platform, stdio] of [
      ['win32', ['ignore', 'pipe', 'pipe', 'ipc']],
      ['linux', ['ignore', 'pipe', 'pipe']],
      ['darwin', ['ignore', 'pipe', 'pipe']],
    ] as const) {
      const child = await startReadyChild(platform)
      expect(mocks.spawn.mock.lastCall?.[2]).toMatchObject({ stdio })
      // Only the spawn options are under test here: end the child at once, not after a drain.
      child.connected = false
      await manager.stopOwnedLocalWorker()
    }
  })

  it('asks a ready win32 Worker to shut down and kills it only after the stop timeout', async () => {
    const child = await startReadyChild('win32')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    const stopped = manager.stopOwnedLocalWorker()
    await Promise.resolve()

    expect(child.send).toHaveBeenCalledTimes(1)
    expect(child.send.mock.calls[0]?.[0]).toEqual({ type: WORKER_PARENT_SHUTDOWN })
    expect(child.kill).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(LOCAL_WORKER_STOP_TIMEOUT_MS - 1)
    expect(child.kill).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(child.kill).toHaveBeenCalledTimes(1)
    await expect(stopped).resolves.toBe(true)
  })

  it('does not kill a win32 Worker that drains and exits within the stop timeout', async () => {
    const child = await startReadyChild('win32')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    const stopped = manager.stopOwnedLocalWorker()
    await Promise.resolve()
    child.exitCode = 0
    child.emit('exit', 0)
    await expect(stopped).resolves.toBe(true)
    await vi.advanceTimersByTimeAsync(LOCAL_WORKER_STOP_TIMEOUT_MS * 2)

    expect(child.send).toHaveBeenCalledTimes(1)
    expect(child.kill).not.toHaveBeenCalled()
  })

  it('terminates a win32 Worker that never became ready at once, without a request', async () => {
    setPlatform('win32')
    const child = createMockChild()
    mocks.spawn.mockImplementationOnce(() => child)
    const started = manager.startLocalWorker()
    await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledTimes(1))
    manager.beginLocalWorkerShutdown()

    await manager.stopOwnedLocalWorker()

    expect(child.send).not.toHaveBeenCalled()
    expect(child.kill).toHaveBeenCalledTimes(1)
    await expect(started).resolves.toEqual({ status: 'stopped', connection: null })
  })

  it('terminates a win32 Worker whose IPC channel is closed at once', async () => {
    const child = await startReadyChild('win32')
    child.connected = false

    await manager.stopOwnedLocalWorker()

    expect(child.send).not.toHaveBeenCalled()
    expect(child.kill).toHaveBeenCalledTimes(1)
  })

  it('terminates at once when a start attempt is unwound, even after the Worker printed ready', async () => {
    setPlatform('win32')
    const children = [createMockChild(), createMockChild()]
    for (const child of children) {
      mocks.spawn.mockImplementationOnce(() => {
        setTimeout(() => ready(child), 0)
        return child
      })
    }
    mocks.healthy.mockResolvedValue(false)

    await expect(manager.startLocalWorker()).rejects.toThrow(
      'Worker ready payload endpoint is not reachable',
    )

    for (const child of children) {
      expect(child.send).not.toHaveBeenCalled()
      expect(child.kill).toHaveBeenCalled()
    }
  }, 10_000)

  it('asks a ready win32 Worker to shut down gracefully when quit arrives before start returns', async () => {
    setPlatform('win32')
    const child = createMockChild()
    child.send.mockImplementation(() => {
      queueMicrotask(() => {
        child.exitCode = 0
        child.emit('exit', 0)
      })
      return true
    })
    mocks.spawn.mockImplementationOnce(() => {
      setTimeout(() => ready(child), 0)
      return child
    })
    // Quit is requested while the health check of the already-ready Worker is running.
    mocks.healthy.mockImplementation(async () => {
      manager.beginLocalWorkerShutdown()
      return true
    })

    await expect(manager.startLocalWorker()).resolves.toEqual({
      status: 'stopped',
      connection: null,
    })

    expect(child.send).toHaveBeenCalledTimes(1)
    expect(child.send.mock.calls[0]?.[0]).toEqual({ type: WORKER_PARENT_SHUTDOWN })
    expect(child.kill).not.toHaveBeenCalled()
  })

  it('terminates at once when the shutdown request cannot be delivered (error callback)', async () => {
    const child = await startReadyChild('win32')
    child.send.mockImplementation((_message: unknown, callback?: (error: Error | null) => void) => {
      callback?.(new Error('channel closed'))
      return false
    })

    await expect(manager.stopOwnedLocalWorker()).resolves.toBe(true)

    expect(child.send).toHaveBeenCalledTimes(1)
    expect(child.kill).toHaveBeenCalledTimes(1)
  })

  it('terminates at once when sending the shutdown request throws', async () => {
    const child = await startReadyChild('win32')
    child.send.mockImplementation(() => {
      throw new Error('ERR_IPC_CHANNEL_CLOSED')
    })

    await expect(manager.stopOwnedLocalWorker()).resolves.toBe(true)

    expect(child.kill).toHaveBeenCalledTimes(1)
  })

  it('sends one request when a stop is requested twice; the second call owns nothing', async () => {
    const child = await startReadyChild('win32')
    child.send.mockImplementation(() => {
      queueMicrotask(() => {
        child.exitCode = 0
        child.emit('exit', 0)
      })
      return true
    })

    const first = manager.stopOwnedLocalWorker()
    const second = await manager.stopOwnedLocalWorker()
    await expect(first).resolves.toBe(true)

    expect(second).toBe(false)
    expect(child.send).toHaveBeenCalledTimes(1)
    expect(child.kill).not.toHaveBeenCalled()
  })

  it.each(['linux', 'darwin'] as const)('keeps SIGTERM on %s', async platform => {
    const child = await startReadyChild(platform)

    await manager.stopOwnedLocalWorker()

    expect(child.send).not.toHaveBeenCalled()
    expect(child.kill).toHaveBeenCalledTimes(1)
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')
  })

  it('still escalates to SIGKILL on linux after the stop timeout', async () => {
    const child = await startReadyChild('linux')
    child.kill.mockImplementation(() => true)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    const stopped = manager.stopOwnedLocalWorker()
    await Promise.resolve()
    expect(child.kill).toHaveBeenCalledTimes(1)
    expect(child.kill).toHaveBeenLastCalledWith('SIGTERM')

    await vi.advanceTimersByTimeAsync(LOCAL_WORKER_STOP_TIMEOUT_MS)
    expect(child.kill).toHaveBeenLastCalledWith('SIGKILL')
    child.exitCode = 0
    child.emit('exit', 0)
    await expect(stopped).resolves.toBe(true)
  })
})
