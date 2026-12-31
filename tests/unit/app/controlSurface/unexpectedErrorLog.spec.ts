import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../../src/app/main/controlSurface/controlSurface'
import { createRuntimeFailureLog } from '../../../../src/app/main/controlSurface/runtimeFailureLog'
import { createUnexpectedErrorLog } from '../../../../src/app/main/controlSurface/unexpectedErrorLog'
import type { ControlSurfaceContext } from '../../../../src/app/main/controlSurface/types'
import { spawnTerminalWithActivity } from '../../../../src/app/main/controlSurface/handlers/terminalAgentActivitySpawn'
import type { TerminalAgentActivityEnvironmentService } from '../../../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentActivityEnvironmentService'
import { readIssueReportLog } from '../../../../src/contexts/issueReport/infrastructure/main/issueReportLogCollector'
import { createAppError, createAppErrorDescriptor } from '../../../../src/shared/errors/appError'

const ctx = { now: () => new Date(0) } as ControlSurfaceContext

function stderrLines() {
  const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  return () => write.mock.calls.map(([chunk]) => String(chunk))
}

async function invokeThrowing(error: unknown, signal?: AbortSignal) {
  return await throwingSurface(() => error)(signal)
}

function throwingSurface(
  next: () => unknown,
  options?: Parameters<typeof createControlSurface>[0],
) {
  const surface = createControlSurface(options)
  surface.register('pty.spawnInMount', {
    kind: 'command',
    validate: payload => payload,
    handle: () => {
      throw next()
    },
    defaultErrorCode: 'terminal.spawn_failed',
  })
  return async (signal?: AbortSignal) =>
    await surface.invoke(signal ? { ...ctx, signal } : ctx, {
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
        failureLog: undefined,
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

describe('the same exception in the log that an issue report carries', () => {
  let userDataPath: string
  let failure: unknown
  let fail: () => Promise<unknown>
  const systemError = (code: string) =>
    Object.assign(new Error('private-message /home/user/project'), {
      code,
      errno: -24,
      syscall: 'open',
      path: '/home/user/private-path',
    })

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime('2026-01-01T10:00:00.000Z')
    userDataPath = await mkdtemp(join(tmpdir(), 'opencove-unexpected-error-'))
    fail = throwingSurface(() => failure, {
      onUnexpectedError: createUnexpectedErrorLog(createRuntimeFailureLog(userDataPath)),
    })
  })
  afterEach(async () => {
    vi.useRealTimers()
    await rm(userDataPath, { recursive: true, force: true })
  })

  const logged = async () => {
    const { content } = await readIssueReportLog(userDataPath, 'runtime-diagnostics.log')
    return content
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line))
  }

  it('holds the fields of the stderr line and nothing of the user', async () => {
    const lines = stderrLines()
    failure = systemError('EMFILE')
    await fail()

    const [line] = await logged()
    expect(line).toEqual({
      ts: '2026-01-01T10:00:00.000Z',
      source: 'control-surface',
      level: 'error',
      event: 'unexpected-operation-error',
      details: {
        operation: 'pty.spawnInMount',
        code: 'terminal.spawn_failed',
        error: { name: 'Error', code: 'EMFILE', errno: -24, syscall: 'open' },
        suppressedCount: 0,
      },
    })
    expect(JSON.stringify(line)).not.toMatch(/private|\/home/u)
    expect(lines()).toHaveLength(1)
  })

  it('takes the same failure once in 60 seconds and then says how many it left out', async () => {
    const lines = stderrLines()
    failure = systemError('EMFILE')
    await fail()
    await fail()
    vi.advanceTimersByTime(59_999)
    await fail()
    // Another error of the same operation is not a repeat.
    failure = systemError('ENOSPC')
    await fail()
    failure = systemError('EMFILE')
    vi.advanceTimersByTime(1)
    await fail()

    expect(
      (await logged()).map(({ details }) => [details.error.code, details.suppressedCount]),
    ).toEqual([
      ['EMFILE', 0],
      ['ENOSPC', 0],
      ['EMFILE', 2],
    ])
    expect(lines()).toHaveLength(5)
  })

  it('answers the caller when the log cannot be written', async () => {
    const lines = stderrLines()
    await writeFile(join(userDataPath, 'logs'), 'not a folder')
    failure = systemError('EMFILE')
    await expect(fail()).resolves.toMatchObject({
      ok: false,
      error: { code: 'terminal.spawn_failed' },
    })
    expect(lines()).toHaveLength(1)
  })
})
