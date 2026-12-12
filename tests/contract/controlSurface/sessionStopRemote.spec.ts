// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { stopSessionProcess } from '../../../src/app/main/controlSurface/handlers/sessionStop'

/** A requested stop marks the session stopped only once its kill was done. */
function runtime(route: 'local' | 'remote', remote: 'confirms' | 'fails' = 'confirms') {
  return {
    ptyStreamHub: { noteStopRequested: vi.fn() },
    ptyRuntime: {
      kill: vi.fn(),
      getSessionRoute: () =>
        route === 'local'
          ? ({ kind: 'local' } as const)
          : ({ kind: 'remote', endpointId: 'remote-1', remoteSessionId: 'r-1' } as const),
      killConfirmed: vi.fn(async () => {
        if (remote === 'fails') {
          throw new Error('remote Worker unreachable')
        }
      }),
    },
  }
}

describe('stopSessionProcess', () => {
  it('waits for a remote kill and marks the stop once it is confirmed', async () => {
    const deps = runtime('remote')
    expect(await stopSessionProcess(deps, 's')).toBe('stopped')
    expect(deps.ptyRuntime.killConfirmed).toHaveBeenCalledWith('s')
    expect(deps.ptyRuntime.kill).not.toHaveBeenCalled()
    expect(deps.ptyStreamHub.noteStopRequested).toHaveBeenCalledWith('s')
  })

  it('answers stop_failed without the stop mark when the remote kill fails', async () => {
    const deps = runtime('remote', 'fails')
    expect(await stopSessionProcess(deps, 's')).toBe('stop_failed')
    expect(deps.ptyStreamHub.noteStopRequested).not.toHaveBeenCalled()
  })

  it('kills a local session as before', async () => {
    const deps = runtime('local')
    expect(await stopSessionProcess(deps, 's')).toBe('stopped')
    expect(deps.ptyRuntime.kill).toHaveBeenCalledWith('s')
    expect(deps.ptyRuntime.killConfirmed).not.toHaveBeenCalled()
    expect(deps.ptyStreamHub.noteStopRequested).toHaveBeenCalledWith('s')
  })

  it('lets a failing local kill throw, unmarked, as before', async () => {
    const deps = runtime('local')
    deps.ptyRuntime.kill.mockImplementation(() => {
      throw new Error('kill failed')
    })
    await expect(stopSessionProcess(deps, 's')).rejects.toThrow('kill failed')
    expect(deps.ptyStreamHub.noteStopRequested).not.toHaveBeenCalled()
  })

  it('keeps a runtime without an answered kill (tests, plugins) on kill', async () => {
    const deps = { ptyStreamHub: { noteStopRequested: vi.fn() }, ptyRuntime: { kill: vi.fn() } }
    expect(await stopSessionProcess(deps, 's')).toBe('stopped')
    expect(deps.ptyRuntime.kill).toHaveBeenCalledWith('s')
  })
})
