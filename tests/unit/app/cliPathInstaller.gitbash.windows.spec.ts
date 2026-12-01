// @vitest-environment node
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '', getAppPath: () => '', isPackaged: true },
}))

const { publishWindowsLaunchers } = await import('../../../src/app/main/cli/cliPathInstaller')

const isWindows = process.platform === 'win32'

const GIT_BASH = [
  join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
  join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Git', 'bin', 'bash.exe'),
].find(candidate => existsSync(candidate))

const POWERSHELL = join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
)

// The WSL guest CI prepares (scripts/prepare-wsl-native-arguments.ps1). In GitHub Actions a
// missing guest is a failure, not a skip: the row below is the proof a WSL shell gets no broken
// command.
const WSL_DISTRO = process.env.OPENCOVE_TEST_WSL_DISTRO
const WSL_REQUIRED = process.env.GITHUB_ACTIONS === 'true'

// Every location the installer must survive: spaces, (x86), &, %, !, ^, non-ASCII, apostrophe.
const LOCATIONS = [
  ['spaces', 'Open Cove App'],
  ['parentheses', 'Program Files (x86)'],
  ['ampersand', 'Tom & Jerry'],
  ['percent pair', 'p%PATH%q'],
  ['lone percent', '50%off'],
  ['bang', 'wow!name'],
  ['caret', 'care^t'],
  ['non-ASCII', 'Ünï cødé 日本'],
  ['non-ASCII with specials', "Ñandú & Co (x86) 50%PATH%! ^'"],
  ['apostrophe', "O'Brien"],
] as const

const ARGS = ['ping', 'two words', "it's", 'say "hi"', 'a&b']

describe.runIf(isWindows)('Windows launchers run by Git Bash, PowerShell, cmd and WSL', () => {
  let scratch = ''
  let preload = ''
  let node = ''

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'opencove-gitbash-'))
    node = join(scratch, 'node.exe')
    try {
      linkSync(process.execPath, node)
    } catch {
      copyFileSync(process.execPath, node)
    }
    // The stand-in never loads the (nonexistent) CLI entry: this preload reports and exits first.
    preload = join(scratch, 'preload.cjs')
    writeFileSync(
      preload,
      `const report = JSON.stringify({ argv: process.argv.slice(1), runAsNode: process.env.ELECTRON_RUN_AS_NODE })
require('node:fs').writeSync(1, report)
process.exit(Number(process.env.STANDIN_EXIT || 0))`,
    )
  })

  afterAll(() => rmSync(scratch, { recursive: true, force: true }))

  // Everything Install CLI writes next to each other, as the installer writes it.
  async function publish(launcher: string, electron: string, script: string): Promise<void> {
    await publishWindowsLaunchers(launcher, electron, script)
  }

  function install(name: string): { launcher: string; electron: string; root: string } {
    const root = join(scratch, name)
    mkdirSync(join(root, 'bin'), { recursive: true })
    mkdirSync(join(root, 'app'), { recursive: true })
    const electron = join(root, 'app', 'node.exe')
    try {
      linkSync(node, electron)
    } catch {
      copyFileSync(node, electron)
    }
    return { launcher: join(root, 'bin', 'opencove.cmd'), electron, root }
  }

  function env(launcher: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    return {
      ...process.env,
      PATH: `${dirname(launcher)};${process.env.PATH}`,
      NODE_OPTIONS: `--require=${preload}`,
      ...extra,
    }
  }

  // A login shell, as a user's Git Bash terminal is; `opencove` is found through PATH by name.
  // The arguments are typed into a script, as a user types them: MSYS's own command-line parser
  // would re-read a quote in a bash.exe argument (measured on run 46646862370), which is the
  // transport, not the shim.
  let runs = 0
  function runGitBash(
    launcher: string,
    args: string[],
    extra: Record<string, string> = {},
  ): { status: number | null; stdout: string; stderr: string } {
    expect(GIT_BASH, 'Git for Windows (bash.exe) is not installed').toBeDefined()
    const typed = args.map(argument => `'${argument.replaceAll("'", `'\\''`)}'`).join(' ')
    const file = join(scratch, `typed-${(runs += 1)}.sh`)
    writeFileSync(file, `opencove ${typed}\n`)
    const result = spawnSync(GIT_BASH!, ['-l', file], {
      encoding: 'utf8',
      env: env(launcher, extra),
      timeout: 60_000,
    })
    expect(result.error).toBeUndefined()
    return { status: result.status, stdout: result.stdout, stderr: result.stderr }
  }

  it('finds the installed launcher by name in Git Bash', async () => {
    const { launcher, electron, root } = install('discovery')
    const script = join(root, 'app', 'resources', 'app.asar', 'out', 'cli', 'opencove.mjs')
    await publish(launcher, electron, script)

    const result = runGitBash(launcher, ['ping'])

    expect(result.stderr).not.toContain('command not found')
    expect(result.status).toBe(0)
  })

  it.each(LOCATIONS)(
    'runs the stand-in from Git Bash with its arguments and exit code: %s',
    async (_label, name) => {
      const { launcher, electron, root } = install(name)
      const script = join(root, 'app', 'resources', 'app.asar', 'out', 'cli', 'opencove.mjs')
      await publish(launcher, electron, script)

      const result = runGitBash(launcher, ARGS, { STANDIN_EXIT: '7' })

      expect(result.stderr).not.toContain('CLI entry not found')
      expect(result.status).toBe(7)
      expect(JSON.parse(result.stdout)).toEqual({ argv: [script, ...ARGS], runAsNode: '1' })
    },
  )

  it.each(LOCATIONS)(
    'reports a missing script outside any archive from Git Bash: %s',
    async (_label, name) => {
      const { launcher, electron, root } = install(name)
      const script = join(root, 'app', 'app.asar.bak', 'out', 'cli', 'opencove.mjs')
      await publish(launcher, electron, script)

      const result = runGitBash(launcher, ['ping'])

      expect(result.status).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain(`[opencove] CLI entry not found: ${script}`)
    },
  )

  it.each(LOCATIONS)(
    'reports a missing executable with the whole path from Git Bash: %s',
    async (_label, name) => {
      const { launcher, root } = install(name)
      const electron = join(root, 'app', 'missing.exe')
      await publish(launcher, electron, join(root, 'app', 'app.asar', 'opencove.mjs'))

      const result = runGitBash(launcher, ['ping'])

      expect(result.status).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain(`[opencove] OpenCove executable not found: ${electron}`)
    },
  )

  it('runs a script that exists outside an archive from Git Bash', async () => {
    const { launcher, electron, root } = install('plain')
    const script = join(root, 'app', 'opencove.mjs')
    writeFileSync(script, '')
    await publish(launcher, electron, script)

    const result = runGitBash(launcher, ['ping'])

    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout).argv).toEqual([script, 'ping'])
  })

  it('runs from Git Bash under a non-ASCII %LOCALAPPDATA% profile folder', async () => {
    const localAppData = join(scratch, 'José Ünï 日本', 'Local')
    const app = join(localAppData, 'app')
    const launcher = join(localAppData, 'OpenCove', 'bin', 'opencove.cmd')
    mkdirSync(dirname(launcher), { recursive: true })
    mkdirSync(app, { recursive: true })
    const electron = join(app, 'node.exe')
    copyFileSync(node, electron)
    const script = join(app, 'resources', 'app.asar', 'out', 'cli', 'opencove.mjs')
    await publish(launcher, electron, script)

    const result = runGitBash(launcher, ARGS, { LOCALAPPDATA: localAppData, STANDIN_EXIT: '7' })

    expect(result.status).toBe(7)
    expect(JSON.parse(result.stdout)).toEqual({ argv: [script, ...ARGS], runAsNode: '1' })
  })

  it('does not leak ELECTRON_RUN_AS_NODE into the calling Git Bash', async () => {
    const { launcher, electron, root } = install('leak')
    const script = join(root, 'app', 'opencove.mjs')
    writeFileSync(script, '')
    await publish(launcher, electron, script)
    expect(GIT_BASH).toBeDefined()

    const { ELECTRON_RUN_AS_NODE: _inherited, ...rest } = env(launcher)
    const result = spawnSync(
      GIT_BASH!,
      ['-lc', 'opencove ping >/dev/null; echo "[${ELECTRON_RUN_AS_NODE-unset}]"'],
      { encoding: 'utf8', env: rest, timeout: 60_000 },
    )

    expect(result.stdout.trim()).toBe('[unset]')
  })

  it('keeps the bare name running the .cmd launcher in cmd and PowerShell', async () => {
    const { launcher, electron, root } = install('Open Cove App')
    const script = join(root, 'app', 'resources', 'app.asar', 'out', 'cli', 'opencove.mjs')
    await publish(launcher, electron, script)

    const cmd = spawnSync('cmd.exe', ['/d', '/s', '/c', '"opencove ping "two words" "a&b""'], {
      encoding: 'utf8',
      windowsVerbatimArguments: true,
      env: env(launcher, { STANDIN_EXIT: '7' }),
      timeout: 60_000,
    })
    expect(cmd.status).toBe(7)
    expect(JSON.parse(cmd.stdout).argv).toEqual([script, 'ping', 'two words', 'a&b'])

    const powershell = spawnSync(
      POWERSHELL,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-Command opencove).Source; opencove ping 'two words'; exit $LASTEXITCODE`,
      ],
      { encoding: 'utf8', env: env(launcher, { STANDIN_EXIT: '7' }), timeout: 60_000 },
    )
    const [source, report] = powershell.stdout.trim().split(/\r?\n/)
    expect(source.toLowerCase()).toBe(launcher.toLowerCase())
    expect(powershell.status).toBe(7)
    expect(JSON.parse(report).argv).toEqual([script, 'ping', 'two words'])
  })

  // WSL appends the Windows PATH by default, so the Windows launcher folder is on a WSL shell's
  // PATH as /mnt/c/... and its files are executable there.
  it.runIf(Boolean(WSL_DISTRO) || WSL_REQUIRED)(
    'gives a WSL shell a clear message, not a run and not a silent failure',
    async () => {
      expect(WSL_DISTRO, 'the CI WSL guest was not prepared').toBeTruthy()
      const { launcher, electron, root } = install('Open Cove App')
      const script = join(root, 'app', 'resources', 'app.asar', 'out', 'cli', 'opencove.mjs')
      await publish(launcher, electron, script)
      const reportFile = join(scratch, 'wsl-report.json')

      const result = spawnSync(
        'wsl.exe',
        [
          '--distribution',
          WSL_DISTRO!,
          '--exec',
          '/bin/bash',
          '-c',
          'PATH="$PATH:$(wslpath -u "$1")"; opencove ping; echo "exit=$?"',
          'bash',
          dirname(launcher),
        ],
        {
          encoding: 'utf8',
          env: env(launcher, { REPORT_FILE: reportFile, WSL_UTF8: '1' }),
          timeout: 60_000,
        },
      )

      expect(result.error).toBeUndefined()
      expect(result.stderr).not.toContain('command not found')
      expect(result.stderr).toContain('[opencove]')
      expect(result.stderr).toContain(electron)
      expect(result.stdout.trim()).toBe('exit=127')
      expect(existsSync(reportFile)).toBe(false)
      expect(readFileSync(join(dirname(launcher), 'opencove'), 'utf8')).toContain(
        '__OPENCOVE_CLI_WRAPPER__',
      )
    },
    90_000,
  )
})
