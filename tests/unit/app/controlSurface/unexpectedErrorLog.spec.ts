import { afterEach, describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../../src/app/main/controlSurface/controlSurface'
import type { ControlSurfaceContext } from '../../../../src/app/main/controlSurface/types'
import { spawnTerminalWithActivity } from '../../../../src/app/main/controlSurface/handlers/terminalAgentActivitySpawn'
import type { TerminalAgentActivityEnvironmentService } from '../../../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentActivityEnvironmentService'
import { createAppError, createAppErrorDescriptor } from '../../../../src/shared/errors/appError'

const ctx = { now: () => new Date(0) } as ControlSurfaceContext

function stderrLines() {
  const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  return () => write.mock.calls.map(([chunk]) => String(chunk))
}

async function invokeThrowing(error: unknown, signal?: AbortSignal) {
  const surface = createControlSurface()
  surface.register('pty.spawnInMount', {
    kind: 'command',
    validate: payload => payload,
    handle: () => {
      throw error
    },
    defaultErrorCode: 'terminal.spawn_failed',
  })
  return await surface.invoke(signal ? { ...ctx, signal } : ctx, {
    kind: 'command',
    id: 'pty.spawnInMount',
    payload: { env: { TOKEN: 'private-payload' } },
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('an unexpected exception at the Control Surface boundary (#947)', () => {
  it('leaves one line with the operation, the fallback code and the system-call evidence', async () => {
    const lines = stderrLines()
    const error = Object.assign(new RangeError('private-message /home/user/project'), {
      code: 'EMFILE',
      errno: -24,
      syscall: 'open',
      path: '/home/user/private-path',
    })

    await expect(invokeThrowing(error)).resolves.toMatchObject({
      ok: false,
      error: { code: 'terminal.spawn_failed' },
    })
    expect(lines()).toHaveLength(1)
    const [, json] = lines()[0]!.split('[opencove] unexpected operation error ')
    expect(JSON.parse(json!)).toEqual({
      operation: 'pty.spawnInMount',
      code: 'terminal.spawn_failed',
      error: { name: 'RangeError', code: 'EMFILE', errno: -24, syscall: 'open' },
    })
  })

  it('writes nothing about a request that ended because its caller left', async () => {
    const lines = stderrLines()
    const caller = new AbortController()
    caller.abort()
    await invokeThrowing(caller.signal.reason, caller.signal)
    await invokeThrowing(new DOMException('stopped', 'AbortError'), caller.signal)
    expect(lines()).toEqual([])

    // The caller left, but this is what went wrong; and an abort of a waiting caller is no answer.
    await invokeThrowing(Object.assign(new Error('x'), { code: 'EMFILE' }), caller.signal)
    await invokeThrowing(new DOMException('stopped', 'AbortError'))
    expect(lines()).toHaveLength(2)
  })

  it.each([
    ['a thrown string', 'private-string', { name: 'string' }],
    [
      'a name that is not an identifier',
      Object.assign(new Error('x'), { name: 'private name /home' }),
      { name: 'Error' },
    ],
    [
      'the system call behind a wrapper such as a failed fetch',
      new TypeError('fetch failed', {
        cause: Object.assign(new Error('connect private-host'), {
          code: 'ECONNREFUSED',
          errno: -111,
          syscall: 'connect',
        }),
      }),
      { name: 'TypeError', code: 'ECONNREFUSED', errno: -111, syscall: 'connect' },
    ],
  ])('describes %s without its text', async (_name, error, expected) => {
    const lines = stderrLines()
    await invokeThrowing(error)
    expect(lines()).toHaveLength(1)
    expect(lines()[0]).toContain(JSON.stringify({ error: expected }).slice(1, -1))
    expect(lines()[0]).not.toContain('private')
  })

  it.each([
    ['an application error', createAppError('terminal.spawn_failed')],
    ['an error descriptor', createAppErrorDescriptor('worker.unavailable')],
  ])('stays quiet for %s: that is an answer', async (_name, error) => {
    const lines = stderrLines()
    await expect(invokeThrowing(error)).resolves.toMatchObject({ ok: false })
    expect(lines()).toEqual([])
  })

  it('still answers when stderr is closed', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => {
      throw new Error('EPIPE')
    })
    await expect(invokeThrowing(new Error('boom'))).resolves.toMatchObject({
      ok: false,
      error: { code: 'terminal.spawn_failed' },
    })
  })

  it('does not repeat a failure the spawn log has already recorded', async () => {
    const lines = stderrLines()
    const prepareError = Object.assign(new Error('private'), { code: 'ENOSPC' })
    const spawn = spawnTerminalWithActivity(
      { spawnSession: vi.fn() },
      {
        activity: {
          prepare: async () => await Promise.reject(prepareError),
        } as unknown as TerminalAgentActivityEnvironmentService,
        args: [],
        cols: 80,
        command: '/bin/sh',
        cwd: '/tmp',
        env: undefined,
        interactiveShell: true,
        rows: 24,
      },
    )
    const error = await spawn.catch((caught: unknown) => caught)
    await expect(invokeThrowing(error)).resolves.toMatchObject({
      ok: false,
      error: { code: 'terminal.spawn_failed' },
    })
    expect(lines()).toEqual([
      '[opencove] terminal.spawn_failed {"stage":"prepare","name":"Error","code":"ENOSPC"}\n',
    ])
  })
})
