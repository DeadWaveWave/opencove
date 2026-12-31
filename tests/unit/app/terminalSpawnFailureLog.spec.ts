import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawnTerminalWithActivity } from '../../../src/app/main/controlSurface/handlers/terminalAgentActivitySpawn'
import { terminalSpawnFailureEvidence } from '../../../src/app/main/controlSurface/handlers/terminalSpawnFailureLog'
import { createTerminalSpawnApplicationError } from '../../../src/shared/errors/terminalSpawnError'

const spawnOptions = {
  activity: undefined,
  failureLog: undefined,
  args: ['-c', 'echo private-argv'],
  cols: 80,
  command: '/bin/sh',
  cwd: '/tmp',
  env: { PRIVATE_TOKEN: 'private-env' },
  interactiveShell: false,
  rows: 24,
}

function systemError(): Error {
  return Object.assign(new Error('[pty-host] spawn failed: Error: /bin/sh private-argv'), {
    code: 'EAGAIN',
    errno: -11,
    syscall: 'fork',
  })
}

describe('terminal.spawn_failed log (#947)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps the system-call evidence and the PTY host reason, never the message tail', () => {
    expect(terminalSpawnFailureEvidence('spawn', systemError())).toEqual({
      stage: 'spawn',
      name: 'Error',
      code: 'EAGAIN',
      errno: -11,
      syscall: 'fork',
      ptyHost: 'spawn failed',
    })
    expect(
      terminalSpawnFailureEvidence('spawn', new Error('[pty-host] exited with code 1')),
    ).toMatchObject({ ptyHost: 'exited with code 1' })
    expect(terminalSpawnFailureEvidence('spawn', new Error('/home/me/secret'))).toEqual({
      stage: 'spawn',
      name: 'Error',
    })
  })

  it('writes one stderr line where a spawn error becomes terminal.spawn_failed', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const runtime = { spawnSession: vi.fn(async () => Promise.reject(systemError())) }

    await expect(spawnTerminalWithActivity(runtime, spawnOptions)).rejects.toMatchObject({
      code: 'terminal.spawn_failed',
    })

    const lines = write.mock.calls.map(([chunk]) => String(chunk))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('[opencove] terminal.spawn_failed ')
    expect(lines[0]).toContain('"code":"EAGAIN"')
    expect(lines[0]).toContain('"errno":-11')
    expect(lines[0]).toContain('"syscall":"fork"')
    expect(lines[0]).not.toContain('private')
  })

  it('stays quiet for a refusal that is not terminal.spawn_failed', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const runtime = {
      spawnSession: vi.fn(async () =>
        Promise.reject(createTerminalSpawnApplicationError('invalid_spawn_arguments')),
      ),
    }

    await expect(spawnTerminalWithActivity(runtime, spawnOptions)).rejects.toMatchObject({
      code: 'common.invalid_input',
    })
    expect(write).not.toHaveBeenCalled()
  })
})
