import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as realSleep } from 'node:timers/promises'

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
  readRuntimeAppVersion: () => '0.7.0',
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
    createdAt: '2026-11-29T00:00:00.000Z',
    appVersion: '0.7.0',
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

function exitsAfter(child: MockChild, ms: number, code: number | null) {
  return () => {
    setTimeout(() => {
      child.exitCode = code
      child.emit('exit', code)
    }, ms)
    return child
  }
}

function becomesReadyAfter(child: MockChild, ms: number) {
  return () => {
    setTimeout(() => child.stdout.write(`${JSON.stringify(readyConnection(child))}\n`), ms)
    return child
  }
}

// Fake time for the clock; real timers stay real so the start path's file I/O can finish between
// steps. Advance until the start settles (capped), never a fixed count: a fixed count hangs when the
// machine is slow.
async function advanceUntilSettled(operation: Promise<unknown>): Promise<void> {
  let settled = false
  void operation.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    },
  )
  for (let step = 0; step < 800; step += 1) {
    await vi.advanceTimersByTimeAsync(250)
    if (settled) {
      return
    }
    await realSleep(2)
  }
}

function useFakeClock(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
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

    await expect(manager.startLocalWorker()).resolves.toEqual({
      status: 'running',
      connection: readyConnection(readyChild),
    })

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

  it('keeps the last words of the Worker that was tried last', async () => {
    const first = createMockChild()
    const second = createMockChild()
    mocks.spawn
      .mockImplementationOnce(
        exitsWith(first, 1, () => first.stderr.write('[opencove-worker] Error: first\n')),
      )
      // The pipe of an ended process can deliver its last output after the exit.
      .mockImplementationOnce(() => {
        exitsWith(second, 1)()
        setTimeout(() => second.stderr.write('[opencove-worker] Error: disk is full\n'), 5)
        return second
      })

    const error = await manager.startLocalWorker().catch((caught: unknown) => caught)
    await vi.waitFor(() => {
      expect((error as { workerMessage(): string | null }).workerMessage()).toBe(
        'Error: disk is full',
      )
    })
  }, 10_000)

  it('fails at once when the system refuses to start the process', async () => {
    const refused = (): MockChild => {
      const child = createMockChild()
      setTimeout(() => {
        child.exitCode = -13
        child.emit('error', new Error('spawn EACCES'))
      }, 0)
      return child
    }
    mocks.spawn.mockImplementationOnce(refused).mockImplementationOnce(refused)

    await expect(manager.startLocalWorker()).rejects.toThrow('spawn EACCES')
  }, 10_000)

  it('classifies a missing ready line as a timeout, after exactly the ready limit', async () => {
    useFakeClock()
    mocks.spawn
      .mockImplementationOnce(() => createMockChild())
      .mockImplementationOnce(becomesReady(createMockChild()))

    const started = manager.startLocalWorker()
    await advanceUntilSettled(started)
    await expect(started).resolves.toMatchObject({ status: 'running' })

    const lines = startLines()
    expect(lines[0]).toBe(
      '[opencove] local worker start attempt 1 failed after 7500 ms: timeout (no ready line within 7500 ms)\n',
    )
    expect(lines[1]).toBe('[opencove] local worker start: retrying once\n')
  }, 10_000)

  it('keeps the timeout message byte-identical when both attempts time out', async () => {
    useFakeClock()
    mocks.spawn
      .mockImplementationOnce(() => createMockChild())
      .mockImplementationOnce(() => createMockChild())

    const started = manager.startLocalWorker().catch((caught: unknown) => caught)
    await advanceUntilSettled(started)
    const error = await started

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('Timed out waiting for worker ready payload')
  }, 10_000)

  it('logs the elapsed time of an exit, measured from the spawn', async () => {
    useFakeClock()
    mocks.spawn
      .mockImplementationOnce(exitsAfter(createMockChild(), 1200, 3))
      .mockImplementationOnce(becomesReady(createMockChild()))

    const started = manager.startLocalWorker()
    await advanceUntilSettled(started)
    await started

    expect(startLines()[0]).toBe(
      '[opencove] local worker start attempt 1 failed after 1200 ms: exited before ready (code=3)\n',
    )
  }, 10_000)

  it('reports an exit without a code as code=1 in the message and the line', async () => {
    mocks.spawn
      .mockImplementationOnce(exitsAfter(createMockChild(), 0, null))
      .mockImplementationOnce(exitsAfter(createMockChild(), 0, null))

    const error = await manager.startLocalWorker().catch((caught: unknown) => caught)

    expect((error as Error).message).toBe('Worker exited before ready (code=1)')
    expect(startLines()[0]).toContain('exited before ready (code=1)')
  }, 10_000)

  it('names the signal that ended a Worker instead of an exit code it never had', async () => {
    const killed = (): MockChild => {
      const child = createMockChild()
      setTimeout(() => {
        child.signalCode = 'SIGKILL'
        child.emit('exit', null, 'SIGKILL')
      }, 0)
      return child
    }
    mocks.spawn.mockImplementationOnce(killed).mockImplementationOnce(killed)

    const error = await manager.startLocalWorker().catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      message: 'Worker exited before ready (signal=SIGKILL)',
      exitCode: null,
      exitSignal: 'SIGKILL',
    })
    expect(startLines()[0]).toContain('exited before ready (signal=SIGKILL)')
  }, 10_000)

  it('logs the spawn-to-ready time, not the total, for an unreachable endpoint', async () => {
    useFakeClock()
    mocks.healthy.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 400))
      return false
    })
    mocks.spawn
      .mockImplementationOnce(becomesReadyAfter(createMockChild(), 100))
      .mockImplementationOnce(becomesReady(createMockChild()))

    const started = manager.startLocalWorker()
    await advanceUntilSettled(started)
    await started

    expect(startLines()[0]).toBe(
      '[opencove] local worker start attempt 1 failed after 100 ms: endpoint unreachable (health check 400 ms)\n',
    )
  }, 10_000)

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

  it('refuses a Worker that appeared during recovery when it is too old', async () => {
    mocks.spawn.mockImplementationOnce(exitsWith(createMockChild(), 1))
    const raced = { ...readyConnection(createMockChild()), appVersion: '0.5.3' }
    mocks.resolveInfo.mockImplementation(async () =>
      mocks.spawn.mock.calls.length > 0 ? raced : null,
    )

    await expect(manager.startLocalWorker()).rejects.toMatchObject({
      details: { reason: 'worker_too_old', workerVersion: '0.5.3' },
    })
    expect(mocks.spawn).toHaveBeenCalledTimes(1)
    expect(startLines().join('')).not.toContain('using the Worker')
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

    expect(mocks.spawn).toHaveBeenCalledTimes(1)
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
