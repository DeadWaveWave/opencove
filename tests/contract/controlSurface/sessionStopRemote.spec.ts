// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  killSessionConfirmed,
  stopSessionProcess,
} from '../../../src/app/main/controlSurface/handlers/sessionStop'
import { createAppError } from '../../../src/shared/errors/appError'

/**
 * A hub that keeps the stop mark the way PtyStreamHub does: marked only while running, and read
 * when the exit arrives (what the terminal run records as `stopped`).
 */
function fakeHub(status: 'running' | 'exited' = 'running') {
  const marks = new Set<string>()
  const recorded = new Map<string, { stopped: boolean }>()
  let current = status
  return {
    noteStopRequested: vi.fn((sessionId: string) => {
      if (current === 'running') {
        marks.add(sessionId)
      }
    }),
    clearStopRequested: vi.fn((sessionId: string) => {
      marks.delete(sessionId)
    }),
    observeSessionProcess: (_sessionId: string) => ({ status: current, exitCode: null }),
    /** The PTY exit reaching the hub: the exit recorder reads the mark at this moment. */
    exit(sessionId: string) {
      current = 'exited'
      recorded.set(sessionId, { stopped: marks.has(sessionId) })
    },
    marked: (sessionId: string) => marks.has(sessionId),
    recorded,
  }
}

type RemoteAnswer = 'confirms' | 'fails' | 'not_found' | 'exit_first'

/** A requested stop is marked before the kill and the mark is cleared when the kill did not happen. */
function runtime(route: 'local' | 'remote', remote: RemoteAnswer = 'confirms') {
  const ptyStreamHub = fakeHub()
  return {
    ptyStreamHub,
    ptyRuntime: {
      kill: vi.fn(),
      getSessionRoute: () =>
        route === 'local'
          ? ({ kind: 'local' } as const)
          : ({ kind: 'remote', endpointId: 'remote-1', remoteSessionId: 'r-1' } as const),
      killConfirmed: vi.fn(async (sessionId: string) => {
        if (remote === 'fails') {
          throw new Error('remote Worker unreachable')
        }
        if (remote === 'not_found') {
          throw createAppError('session.not_found')
        }
        if (remote === 'exit_first') {
          // The exit travels on the stream connection and reaches the hub before the HTTP reply.
          ptyStreamHub.exit(sessionId)
        }
      }),
    },
  }
}

describe('stopSessionProcess', () => {
  it('waits for a remote kill and keeps the stop mark once it is confirmed', async () => {
    const deps = runtime('remote')
    expect(await stopSessionProcess(deps, 's')).toBe('stopped')
    expect(deps.ptyRuntime.killConfirmed).toHaveBeenCalledWith('s')
    expect(deps.ptyRuntime.kill).not.toHaveBeenCalled()
    expect(deps.ptyStreamHub.marked('s')).toBe(true)
  })

  it('records a remote exit that arrives before the kill is confirmed as a stop', async () => {
    const deps = runtime('remote', 'exit_first')
    expect(await stopSessionProcess(deps, 's')).toBe('stopped')
    expect(deps.ptyStreamHub.recorded.get('s')).toEqual({ stopped: true })
  })

  it('answers stop_failed and leaves no stop mark when the remote kill fails', async () => {
    const deps = runtime('remote', 'fails')
    expect(await stopSessionProcess(deps, 's')).toBe('stop_failed')
    expect(deps.ptyStreamHub.marked('s')).toBe(false)
  })

  it('takes a remote session.not_found as already stopped: the remote session is gone', async () => {
    const deps = runtime('remote', 'not_found')
    expect(await stopSessionProcess(deps, 's')).toBe('stopped')
  })

  it('is a no-op success for a session the hub already shows exited', async () => {
    const deps = runtime('remote', 'fails')
    deps.ptyStreamHub.exit('s')
    expect(await stopSessionProcess(deps, 's')).toBe('stopped')
    expect(deps.ptyRuntime.killConfirmed).not.toHaveBeenCalled()
    expect(deps.ptyRuntime.kill).not.toHaveBeenCalled()
    expect(deps.ptyStreamHub.recorded.get('s')).toEqual({ stopped: false })
  })

  it('kills a local session as before', async () => {
    const deps = runtime('local')
    expect(await stopSessionProcess(deps, 's')).toBe('stopped')
    expect(deps.ptyRuntime.kill).toHaveBeenCalledWith('s')
    expect(deps.ptyRuntime.killConfirmed).not.toHaveBeenCalled()
    expect(deps.ptyStreamHub.marked('s')).toBe(true)
  })

  it('lets a failing local kill throw and leaves no stop mark, as before', async () => {
    const deps = runtime('local')
    deps.ptyRuntime.kill.mockImplementation(() => {
      throw new Error('kill failed')
    })
    await expect(stopSessionProcess(deps, 's')).rejects.toThrow('kill failed')
    expect(deps.ptyStreamHub.marked('s')).toBe(false)
  })

  it('keeps a runtime without an answered kill (tests, plugins) on kill', async () => {
    const deps = { ptyStreamHub: { noteStopRequested: vi.fn() }, ptyRuntime: { kill: vi.fn() } }
    expect(await stopSessionProcess(deps, 's')).toBe('stopped')
    expect(deps.ptyRuntime.kill).toHaveBeenCalledWith('s')
  })
})

/** The kill node.delete and space.archive close with: a row reads what really happened. */
describe('killSessionConfirmed', () => {
  it('rejects when the remote Worker does not confirm the kill (the row says stop_failed)', async () => {
    const { ptyRuntime } = runtime('remote', 'fails')
    await expect(killSessionConfirmed(ptyRuntime, 's')).rejects.toThrow('remote Worker unreachable')
    expect(ptyRuntime.kill).not.toHaveBeenCalled()
  })

  it('resolves once the remote Worker confirmed it, or no longer knows the session', async () => {
    for (const answer of ['confirms', 'not_found'] as const) {
      const { ptyRuntime } = runtime('remote', answer)
      await expect(killSessionConfirmed(ptyRuntime, 's')).resolves.toBeUndefined()
      expect(ptyRuntime.killConfirmed).toHaveBeenCalledWith('s')
    }
  })

  it('kills a local session (and an exited remote window, by its retained cursor) with kill', async () => {
    const { ptyRuntime } = runtime('local')
    await killSessionConfirmed(ptyRuntime, 's')
    expect(ptyRuntime.kill).toHaveBeenCalledWith('s')
    expect(ptyRuntime.killConfirmed).not.toHaveBeenCalled()
  })
})
