import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const mocks = vi.hoisted(() => ({
  directory: '',
  spawn: vi.fn(),
  healthy: vi.fn(),
  resolveInfo: vi.fn(),
}))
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
  resolveControlSurfaceConnectionInfoFromUserData: mocks.resolveInfo,
}))

type Manager = typeof import('../../../src/app/main/worker/localWorkerManager')

type MockChild = EventEmitter & {
  pid: number
  stdout: PassThrough
  stderr: PassThrough
  killed: boolean
  exitCode: number | null
  signalCode: NodeJS.Signals | null
  kill: ReturnType<typeof vi.fn>
}

function createMockChild(): MockChild {
  const child = Object.assign(new EventEmitter(), {
    pid: process.pid,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    killed: false,
    exitCode: null as number | null,
    signalCode: null,
    kill: vi.fn(() => {
      child.exitCode = 0
      child.emit('exit', 0)
      return true
    }),
  }) as MockChild
  return child
}

function readyConnection(child: MockChild) {
  return {
    version: 1,
    pid: child.pid,
    hostname: '127.0.0.1',
    port: 4321,
    token: 'fixture-token',
    createdAt: new Date().toISOString(),
    appVersion: 'test-version',
    startedBy: 'desktop',
  }
}

function exitsWith(child: MockChild, code: number, before?: () => void) {
  return () => {
    setTimeout(() => {
      before?.()
      child.exitCode = code
      child.emit('exit', code)
    }, 0)
    return child
  }
}

function becomesReady(child: MockChild) {
  return () => {
    setTimeout(() => child.stdout.write(`${JSON.stringify(readyConnection(child))}\n`), 0)
    return child
  }
}

describe('local worker manager start attempt diagnostics (#722)', () => {
  let manager: Manager
  let stderrSpy: ReturnType<typeof vi.spyOn>
  let consoleSpies: Array<ReturnType<typeof vi.spyOn>>

  const startLines = (): string[] =>
    stderrSpy.mock.calls
      .map(call => String(call[0]))
      .filter(text => text.startsWith('[opencove] local worker start'))

  beforeEach(async () => {
    vi.resetModules()
    manager = await import('../../../src/app/main/worker/localWorkerManager')
    mocks.directory = await mkdtemp(join(tmpdir(), 'opencove-first-spawn-failure-'))
    await mkdir(join(mocks.directory, 'out', 'main'), { recursive: true })
    await writeFile(join(mocks.directory, 'out', 'main', 'worker.js'), '')
    stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    consoleSpies = [
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'info').mockImplementation(() => {}),
    ]
    mocks.healthy.mockResolvedValue(true)
    mocks.resolveInfo.mockResolvedValue(null)
  })

  afterEach(async () => {
    vi.useRealTimers()
    await manager.stopOwnedLocalWorker()
    stderrSpy.mockRestore()
    for (const spy of consoleSpies) {
      spy.mockRestore()
    }
    vi.clearAllMocks()
    if (mocks.directory) {
      await rm(mocks.directory, { recursive: true, force: true })
    }
    mocks.directory = ''
  })

  it('logs the failed first attempt with its reason, then retrying once, then the ready line', async () => {
    const readyChild = createMockChild()
    mocks.spawn
      .mockImplementationOnce(exitsWith(createMockChild(), 1))
      .mockImplementationOnce(becomesReady(readyChild))

    await expect(manager.startLocalWorker()).resolves.toMatchObject({ status: 'running' })

    expect(mocks.spawn).toHaveBeenCalledTimes(2)
    const lines = startLines()
    expect(lines).toHaveLength(3)
    expect(lines[0]).toMatch(
      /^\[opencove\] local worker start attempt 1 failed after \d+ ms: exited before ready \(code=1\)\n$/,
    )
    expect(lines[1]).toBe('[opencove] local worker start: retrying once\n')
    expect(lines[2]).toMatch(
      /^\[opencove\] local worker start attempt 2 ready: spawn-to-ready \d+ ms, health \d+ ms\n$/,
    )
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled()
    }
  }, 10_000)

  it('logs both failures when the retry fails too, and still throws the retry error unchanged', async () => {
    mocks.spawn
      .mockImplementationOnce(exitsWith(createMockChild(), 1))
      .mockImplementationOnce(exitsWith(createMockChild(), 2))

    await expect(manager.startLocalWorker()).rejects.toThrow('Worker exited before ready (code=2)')

    const lines = startLines()
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain('attempt 1 failed')
    expect(lines[0]).toContain('exited before ready (code=1)')
    expect(lines[1]).toBe('[opencove] local worker start: retrying once\n')
    expect(lines[2]).toMatch(/attempt 2 failed after \d+ ms: exited before ready \(code=2\)\n$/)
  }, 10_000)

  it('classifies a missing ready line as a timeout', async () => {
    vi.useFakeTimers()
    const silentChild = createMockChild()
    const readyChild = createMockChild()
    mocks.spawn
      .mockImplementationOnce(() => silentChild)
      .mockImplementationOnce(becomesReady(readyChild))

    const started = manager.startLocalWorker()
    // 7.5 s ready timeout, then recovery's 1.5 s poll, then the second attempt.
    for (let step = 0; step < 48; step += 1) {
      await vi.advanceTimersByTimeAsync(250)
    }
    await expect(started).resolves.toMatchObject({ status: 'running' })

    const lines = startLines()
    expect(lines[0]).toMatch(
      /^\[opencove\] local worker start attempt 1 failed after \d+ ms: timeout \(no ready line within 7500 ms\)\n$/,
    )
    expect(lines[1]).toBe('[opencove] local worker start: retrying once\n')
  })

  it('does not say retrying once when shutdown was requested after the first attempt failed', async () => {
    mocks.spawn.mockImplementationOnce(
      exitsWith(createMockChild(), 1, () => manager.beginLocalWorkerShutdown()),
    )

    await expect(manager.startLocalWorker()).resolves.toEqual({
      status: 'stopped',
      connection: null,
    })

    expect(mocks.spawn).toHaveBeenCalledTimes(1)
    const lines = startLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('attempt 1 failed')
    expect(lines.join('')).not.toContain('retrying')
  }, 10_000)

  it('does not say retrying once when a reusable Worker appeared during recovery', async () => {
    mocks.spawn.mockImplementationOnce(exitsWith(createMockChild(), 1))
    const raced = readyConnection(createMockChild())
    mocks.resolveInfo.mockImplementation(async () =>
      mocks.spawn.mock.calls.length > 0 ? raced : null,
    )

    await expect(manager.startLocalWorker()).resolves.toMatchObject({
      status: 'running',
      connection: { pid: raced.pid },
    })

    expect(mocks.spawn).toHaveBeenCalledTimes(1)
    const lines = startLines()
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('attempt 1 failed')
    expect(lines[1]).toBe(
      `[opencove] local worker start: using the Worker that appeared during recovery (pid ${raced.pid})\n`,
    )
    expect(lines.join('')).not.toContain('retrying')
  }, 10_000)

  it('reports an unreachable endpoint with the health check time', async () => {
    mocks.healthy.mockResolvedValueOnce(false)
    mocks.spawn
      .mockImplementationOnce(becomesReady(createMockChild()))
      .mockImplementationOnce(becomesReady(createMockChild()))

    await expect(manager.startLocalWorker()).resolves.toMatchObject({ status: 'running' })

    expect(startLines()[0]).toMatch(
      /^\[opencove\] local worker start attempt 1 failed after \d+ ms: endpoint unreachable \(health check \d+ ms\)\n$/,
    )
  }, 10_000)

  it('logs spawn-to-ready and the health check as two separate numbers on success', async () => {
    mocks.spawn.mockImplementation(becomesReady(createMockChild()))
    mocks.healthy.mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 300))
      return true
    })

    await expect(manager.startLocalWorker()).resolves.toMatchObject({ status: 'running' })

    expect(startLines()).toHaveLength(1)
    const match = /spawn-to-ready (\d+) ms, health (\d+) ms\n$/.exec(startLines()[0] ?? '')
    expect(match).not.toBeNull()
    // The ready line arrives at once; only the health check takes the 300 ms.
    expect(Number(match?.[1])).toBeLessThan(250)
    expect(Number(match?.[2])).toBeGreaterThanOrEqual(290)
  })

  it('keeps the thrown messages byte-identical', async () => {
    mocks.spawn
      .mockImplementationOnce(becomesReady(createMockChild()))
      .mockImplementationOnce(becomesReady(createMockChild()))
    mocks.healthy.mockResolvedValue(false)

    const error = await manager.startLocalWorker().catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('Worker ready payload endpoint is not reachable')
  }, 10_000)
})
