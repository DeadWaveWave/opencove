// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveTerminalCommandForTests as resolveTerminalCommand } from '../../../../src/app/main/controlSurface/handlers/nodeControlRuntime'

describe('a terminal command keeps the CLI shim directory first on PATH (#946)', () => {
  let home: string
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'opencove-shim-path-'))
  })
  afterEach(async () => {
    await rm(home, { recursive: true, force: true })
  })

  it('leaves a terminal without a command and a Windows shell to the shell', () => {
    expect(resolveTerminalCommand({ shell: '/bin/bash', command: null })).toEqual({
      shell: '/bin/bash',
      command: null,
      args: null,
    })
    expect(
      resolveTerminalCommand({ shell: 'C:\\Program Files\\Git\\bin\\bash.exe', command: 'make' })
        .args,
    ).toEqual(['-lc', 'make'])
    expect(resolveTerminalCommand({ shell: '/usr/bin/nu', command: 'make' }).args).toEqual([
      '-lc',
      'make',
    ])
    expect(resolveTerminalCommand({ shell: '/bin/zsh', command: 'make' }).args?.[1]).toMatch(
      /OPENCOVE_CLI_SHIM_DIRECTORY[\s\S]*\nmake$/,
    )
  })

  // A login profile that assigns PATH outright, as Debian's /etc/profile does.
  for (const shell of ['/bin/sh', '/bin/bash', '/bin/zsh', '/usr/bin/fish']) {
    it.skipIf(process.platform === 'win32' || !existsSync(shell))(
      `puts it back after a ${shell} login profile replaced PATH`,
      async () => {
        const system = '/usr/bin:/bin'
        await writeFile(join(home, '.profile'), `PATH=${system}\nexport PATH\n`)
        await writeFile(join(home, '.bash_profile'), `PATH=${system}\nexport PATH\n`)
        await writeFile(join(home, '.zprofile'), `PATH=${system}\nexport PATH\n`)
        const shim = join(home, 'shim')
        const env = {
          HOME: home,
          ZDOTDIR: home,
          XDG_CONFIG_HOME: join(home, '.config'),
          OPENCOVE_CLI_SHIM_DIRECTORY: shim,
          PATH: `${shim}:${system}`,
        }
        const { command, args } = resolveTerminalCommand({
          shell,
          command: 'printf "%s|%s" "$PATH" "$?"',
        })
        const printed = execFileSync(command!, args!, { env, encoding: 'utf8' })
        const [path, status] = printed.split('|')
        expect(path.split(':')[0]).toBe(shim)
        expect(path).toContain(system)
        // The prefix leaves the status a command starts with alone.
        expect(status).toBe('0')
        // Without the directory in the environment the command runs as given.
        const plain = execFileSync(command!, args!, {
          env: { ...env, OPENCOVE_CLI_SHIM_DIRECTORY: '' },
          encoding: 'utf8',
        })
        expect(plain.split('|')[0]).toBe(system)
      },
    )
  }
})
