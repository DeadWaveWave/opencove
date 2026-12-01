// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '', getAppPath: () => '', isPackaged: true },
}))

const { buildWindowsShellShim } = await import('../../../src/app/main/cli/cliPathInstaller')

// The Git Bash shim is a POSIX sh script. Its MSYS branch runs here under a fake `uname`, with the
// stand-in a shell script, so the argument and exit-code contract is checked on every platform;
// cliPathInstaller.gitbash.windows.spec.ts runs the same text under the real Git Bash.
describe.skipIf(process.platform === 'win32')('Windows Git Bash shim text, run under sh', () => {
  let scratch = ''
  let fakeBin = ''
  let counter = 0

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'opencove-shim-'))
    fakeBin = join(scratch, 'fake-bin')
    mkdirSync(fakeBin)
    writeFileSync(join(fakeBin, 'uname'), '#!/bin/sh\necho "${FAKE_UNAME-MINGW64_NT-10.0-20348}"\n')
    chmodSync(join(fakeBin, 'uname'), 0o755)
  })

  afterAll(() => rmSync(scratch, { recursive: true, force: true }))

  // Prints one argument per line, then the variable that makes the stand-in run as Node.
  const STAND_IN = `#!/bin/sh
for argument in "$@"; do printf 'arg:%s\\n' "$argument"; done
printf 'runAsNode:%s\\n' "$ELECTRON_RUN_AS_NODE"
exit "\${STANDIN_EXIT:-0}"
`

  function setup(
    name: string,
    options: { cygpath?: boolean; electron?: 'present' | 'missing'; script?: string } = {},
  ): { shim: string; electron: string; script: string; path: string } {
    const root = join(scratch, `${(counter += 1)}-${name}`)
    mkdirSync(join(root, 'app'), { recursive: true })
    const electron = join(root, 'app', 'OpenCove.exe')
    if (options.electron !== 'missing') {
      writeFileSync(electron, STAND_IN)
      chmodSync(electron, 0o755)
    }
    const script = options.script ?? join(root, 'app', 'opencove.mjs')
    if (!options.script) {
      writeFileSync(script, '')
    }
    const shim = join(root, 'opencove')
    writeFileSync(shim, buildWindowsShellShim(electron, script))
    chmodSync(shim, 0o755)
    let path = `${fakeBin}:/usr/bin:/bin`
    if (options.cygpath) {
      // A stand-in for MSYS's cygpath: it records that the shim asked, and returns the path.
      const bin = join(root, 'cygpath-bin')
      mkdirSync(bin)
      writeFileSync(
        join(bin, 'cygpath'),
        `#!/bin/sh\necho "$2" >> "${root}/cygpath.log"\necho "$2"\n`,
      )
      chmodSync(join(bin, 'cygpath'), 0o755)
      path = `${bin}:${path}`
    }
    return { shim, electron, script, path }
  }

  function run(
    target: ReturnType<typeof setup>,
    args: string[],
    env: Record<string, string> = {},
  ): { status: number | null; stdout: string; stderr: string } {
    const result = spawnSync('/bin/sh', [target.shim, ...args], {
      encoding: 'utf8',
      env: { PATH: target.path, ...env },
    })
    return { status: result.status, stdout: result.stdout, stderr: result.stderr }
  }

  const ARGS = ['ping', 'two words', "it's", 'say "hi"', 'a&b', '*', '', '$HOME', '`id`', '-n']
  const NAMES = [
    'spaces App',
    'Program Files (x86)',
    'Tom & Jerry',
    "O'Brien",
    'a$HOME`id`',
    'Ünï 日本',
  ]

  it.each(NAMES)('passes every argument through unsplit, and the exit code: %s', name => {
    const target = setup(name)

    const result = run(target, ARGS, { STANDIN_EXIT: '7' })

    expect(result.status).toBe(7)
    expect(result.stdout.split('\n')).toEqual([
      `arg:${target.script}`,
      ...ARGS.map(argument => `arg:${argument}`),
      'runAsNode:1',
      '',
    ])
  })

  it('passes a zero exit code through as zero, and runs the stand-in as Node only for itself', () => {
    const target = setup('zero')

    const result = spawnSync(
      '/bin/sh',
      ['-c', `"$1" ping; echo "[\${ELECTRON_RUN_AS_NODE-unset}]"`, 'sh', target.shim],
      {
        encoding: 'utf8',
        env: { PATH: target.path },
      },
    )

    expect(result.status).toBe(0)
    expect(result.stdout.trim().split('\n').at(-1)).toBe('[unset]')
  })

  it('asks cygpath for the existence checks and runs the paths it was given', () => {
    const target = setup('cygpath', { cygpath: true })

    const result = run(target, ['ping'])

    expect(result.status).toBe(0)
    expect(result.stdout).toContain(`arg:${target.script}`)
    const asked = readFileSync(join(target.shim, '..', 'cygpath.log'), 'utf8')
    expect(asked.trim().split('\n')).toEqual([target.electron, target.script])
  })

  it.each([
    '/mnt/c/Program Files/OpenCove/app.asar/out/cli/opencove.mjs',
    String.raw`C:\Program Files\OpenCove\resources\app.asar\out\cli\opencove.mjs`,
  ])('does not check a script inside app.asar: %s', script => {
    const target = setup('asar', { script })

    const result = run(target, ['ping'])

    expect(result.stderr).not.toContain('CLI entry not found')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain(`arg:${script}`)
  })

  it.each(NAMES)('reports a missing script outside any archive: %s', name => {
    const target = setup(name, { script: join(scratch, name, 'app.asar.bak', 'opencove.mjs') })

    const result = run(target, ['ping'])

    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toBe(`[opencove] CLI entry not found: ${target.script}\n`)
  })

  it.each(NAMES)('reports a missing executable with the whole path: %s', name => {
    const target = setup(name, { electron: 'missing' })

    const result = run(target, ['ping'])

    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toBe(`[opencove] OpenCove executable not found: ${target.electron}\n`)
  })

  // WSL appends the Windows PATH, so the shim is executable there: it must say what it is and
  // fail like a missing command, never run the Windows program with Linux arguments.
  it.each(['Linux', 'Darwin', ''])(
    'tells a shell that is not MSYS where the Windows install is, and exits 127 (uname %j)',
    uname => {
      const target = setup('wsl')

      const result = run(target, ['ping', 'two words'], { FAKE_UNAME: uname, STANDIN_EXIT: '7' })

      expect(result.status).toBe(127)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain('[opencove]')
      expect(result.stderr).toContain(`OpenCove for Windows is installed at: ${target.electron}`)
    },
  )

  it('prints a Windows path with backslashes as it is, outside MSYS and inside it', () => {
    const electron = String.raw`C:\Users\a\new\AppData\Local\bin\OpenCove.exe`
    const script = String.raw`C:\Users\a\temp\resources\cli.mjs`
    const shim = join(scratch, 'backslashes')
    writeFileSync(shim, buildWindowsShellShim(electron, script))

    for (const [uname, expected] of [
      ['Linux', `OpenCove for Windows is installed at: ${electron}\n`],
      ['MINGW64_NT-10.0', `OpenCove executable not found: ${electron}\n`],
    ]) {
      const result = spawnSync('/bin/sh', [shim], {
        encoding: 'utf8',
        env: { PATH: `${fakeBin}:/usr/bin:/bin`, FAKE_UNAME: uname },
      })

      expect(result.stderr, uname).toContain(expected)
    }
  })

  it.each(['MINGW64_NT-10.0-20348', 'MSYS_NT-10.0-20348', 'CYGWIN_NT-10.0'])(
    'runs under %s',
    uname => {
      const target = setup('msys')

      expect(run(target, ['ping'], { FAKE_UNAME: uname }).status).toBe(0)
    },
  )

  it('is a plain LF shell script that names its owner', () => {
    const text = buildWindowsShellShim(
      String.raw`C:\O'Brien\OpenCove.exe`,
      String.raw`C:\a b\cli.mjs`,
    )

    expect(text.startsWith('#!/bin/sh\n# __OPENCOVE_CLI_WRAPPER__\n')).toBe(true)
    expect(text).toContain('\n# OPENCOVE_INSTALL_OWNER=desktop\n')
    expect(text).toContain('\n# OPENCOVE_WRAPPER_KIND=runtime\n')
    expect(text).toContain(String.raw`# OPENCOVE_ELECTRON_BIN=C:\O'Brien\OpenCove.exe`)
    expect(text).toContain(String.raw`# OPENCOVE_CLI_SCRIPT=C:\a b\cli.mjs`)
    expect(text).toContain(String.raw`ELECTRON_BIN='C:\O'"'"'Brien\OpenCove.exe'`)
    expect(text).not.toContain('\r')
  })
})
