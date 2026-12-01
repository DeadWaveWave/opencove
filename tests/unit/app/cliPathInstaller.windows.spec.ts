// @vitest-environment node
import { spawn, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, win32 } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '', getAppPath: () => '', isPackaged: true },
}))

const {
  buildWindowsPathsFile,
  buildWindowsWrapperScript,
  publishWindowsPathsFile,
  updateWindowsUserPath,
} = await import('../../../src/app/main/cli/cliPathInstaller')

const isWindows = process.platform === 'win32'

const POWERSHELL = join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
)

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

function runPowerShell(script: string, env: Record<string, string>): string {
  const result = spawnSync(
    POWERSHELL,
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 },
  )
  expect(result.error).toBeUndefined()
  expect(result.status, result.stderr).toBe(0)
  return result.stdout
}

// The registry is read and written without OpenCove's own code, so these helpers stay independent.
const SEED_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
$key.DeleteValue($env:T_NAME, $false)
if ($env:T_KIND -ne 'none') {
  $key.SetValue($env:T_NAME, $env:T_VALUE, [Microsoft.Win32.RegistryValueKind]$env:T_KIND)
}
`

const READ_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
$raw = $key.GetValue($env:T_NAME, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
if ($null -eq $raw) { 'none'; '' } else {
  $key.GetValueKind($env:T_NAME).ToString()
  [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($raw))
}
`

const variableName = `OPENCOVE_TEST_PATH_${process.pid}_${Date.now()}`

function seed(kind: 'ExpandString' | 'String' | 'DWord' | 'none', value = ''): void {
  runPowerShell(SEED_SCRIPT, { T_NAME: variableName, T_KIND: kind, T_VALUE: value })
}

function readRaw(): { kind: string; value: string | null } {
  const [kind, encoded] = runPowerShell(READ_SCRIPT, { T_NAME: variableName }).trim().split(/\r?\n/)
  return { kind, value: kind === 'none' ? null : Buffer.from(encoded ?? '', 'base64').toString() }
}

// A top-level window that records WM_SETTINGCHANGE("Environment"), the broadcast that makes
// Explorer, and so every new terminal, reread the user environment.
const LISTEN_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public class EnvironmentListener : NativeWindow {
  public bool Seen;
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x001A && m.LParam != IntPtr.Zero && Marshal.PtrToStringUni(m.LParam) == "Environment") { Seen = true; }
    base.WndProc(ref m);
  }
}
"@
$listener = New-Object EnvironmentListener
$listener.CreateHandle((New-Object System.Windows.Forms.CreateParams))
[Console]::Out.WriteLine('READY')
$deadline = (Get-Date).AddSeconds(40)
while (-not $listener.Seen -and (Get-Date) -lt $deadline) {
  [System.Windows.Forms.Application]::DoEvents()
  Start-Sleep -Milliseconds 25
}
if ($listener.Seen) { 'BROADCAST' } else { 'SILENT' }
`

describe.runIf(isWindows)('Windows user PATH update against the real registry', () => {
  const odd = String.raw`C:\Users\O'Brien Ünï\AppData\Local\Open&Cove (x86) 50%off!^\bin`

  afterAll(() => seed('none'))

  it('adds once, keeps order, unexpanded entries and REG_EXPAND_SZ, and removes only itself', async () => {
    const original = String.raw`C:\Windows\System32;%USERPROFILE%\tools;C:\Trailing\;D:\Keep Me\bin`
    seed('ExpandString', original)

    await updateWindowsUserPath(odd, 'add', variableName)
    expect(readRaw()).toEqual({ kind: 'ExpandString', value: `${original};${odd}` })

    await updateWindowsUserPath(odd, 'add', variableName)
    await updateWindowsUserPath(`${odd.toUpperCase()}\\`, 'add', variableName)
    expect(readRaw()).toEqual({ kind: 'ExpandString', value: `${original};${odd}` })

    await updateWindowsUserPath(odd, 'remove', variableName)
    expect(readRaw()).toEqual({ kind: 'ExpandString', value: original })
  })

  it('broadcasts the environment change to top-level windows', async () => {
    seed('ExpandString', String.raw`C:\Windows\System32`)
    const child = spawn(
      POWERSHELL,
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        Buffer.from(LISTEN_SCRIPT, 'utf16le').toString('base64'),
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let output = ''
    let errors = ''
    child.stdout.on('data', chunk => (output += String(chunk)))
    child.stderr.on('data', chunk => (errors += String(chunk)))
    const finished = new Promise<void>(done => child.once('close', () => done()))
    try {
      const ready = Date.now() + 30_000
      while (!output.includes('READY') && Date.now() < ready && child.exitCode === null) {
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      expect(output, errors).toContain('READY')

      await updateWindowsUserPath(odd, 'add', variableName)
      await finished

      expect(output, errors).toContain('BROADCAST')
    } finally {
      child.kill()
    }
  }, 90_000)

  it('treats an expanded target as present when the value holds the %VAR% spelling', async () => {
    const original = String.raw`C:\Windows\System32;%USERPROFILE%\tools`
    seed('ExpandString', original)

    await updateWindowsUserPath(`${process.env.USERPROFILE}\\tools\\`, 'add', variableName)

    expect(readRaw()).toEqual({ kind: 'ExpandString', value: original })
  })

  it('does not add a second entry for a target that differs only by a trailing backslash', async () => {
    const original = 'C:\\Windows\\System32;C:\\Trailing\\'
    seed('ExpandString', original)

    await updateWindowsUserPath(String.raw`C:\Trailing`, 'add', variableName)

    expect(readRaw()).toEqual({ kind: 'ExpandString', value: original })
  })

  it('sees a quoted or forward-slash spelling of the folder as the same folder', async () => {
    const original = String.raw`C:\Windows\System32;"C:\Program Files\t";C:/fwd/slash`
    seed('ExpandString', original)

    await updateWindowsUserPath(String.raw`C:\Program Files\t`, 'add', variableName)
    await updateWindowsUserPath(String.raw`C:\fwd\slash`, 'add', variableName)
    expect(readRaw()).toEqual({ kind: 'ExpandString', value: original })

    await updateWindowsUserPath(String.raw`C:\Program Files\t`, 'remove', variableName)
    expect(readRaw().value).toBe(String.raw`C:\Windows\System32;C:/fwd/slash`)
    await updateWindowsUserPath('C:\\fwd\\slash\\', 'remove', variableName)
    expect(readRaw().value).toBe(String.raw`C:\Windows\System32`)
  })

  it('logs readable text, not CLIXML, when the value type is refused', async () => {
    seed('DWord', '5')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    const failure = await updateWindowsUserPath(odd, 'add', variableName).then(
      () => null,
      (error: unknown) => error as { debugMessage?: string },
    )

    expect(failure?.debugMessage).toBe(
      'PowerShell user PATH update failed (exit code 1): Unsupported registry value type: DWord',
    )
    expect(logged.mock.calls.flat().join(' ')).not.toContain('CLIXML')
    logged.mockRestore()
  })

  it('keeps a REG_SZ value as REG_SZ', async () => {
    seed('String', String.raw`C:\Windows\System32`)

    await updateWindowsUserPath(odd, 'add', variableName)

    expect(readRaw()).toEqual({ kind: 'String', value: `C:\\Windows\\System32;${odd}` })
  })

  it('creates a missing value as REG_EXPAND_SZ, and uninstall leaves nothing behind', async () => {
    seed('none')

    await updateWindowsUserPath(odd, 'remove', variableName)
    expect(readRaw()).toEqual({ kind: 'none', value: null })

    await updateWindowsUserPath(odd, 'add', variableName)
    expect(readRaw()).toEqual({ kind: 'ExpandString', value: odd })

    await updateWindowsUserPath(odd, 'remove', variableName)
    expect(readRaw()).toEqual({ kind: 'none', value: null })
  })
})

describe.runIf(isWindows)('Windows opencove.cmd launcher run by cmd.exe', () => {
  let scratch = ''
  let preload = ''
  let node = ''

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'opencove-launcher-'))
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
      `const path = require('node:path')
if (path.basename(process.argv[0]).toLowerCase() === 'chcp.exe') {
  // A fake chcp: bare, it prints a localised line; with a page, it logs that page.
  const pages = process.argv.slice(1).map(arg => path.basename(arg))
  if (pages.length === 0) process.stdout.write((process.env.FAKE_CHCP_LINE || '') + '\\r\\n')
  else require('node:fs').appendFileSync(process.env.FAKE_CHCP_LOG, pages.join(' ') + '\\n')
  process.exit(0)
}
const report = JSON.stringify({ argv: process.argv.slice(1), runAsNode: process.env.ELECTRON_RUN_AS_NODE })
// A process with no console cannot be relied on to carry stdout: it may report to a file instead.
if (process.env.REPORT_FILE) require('node:fs').writeFileSync(process.env.REPORT_FILE, report)
else require('node:fs').writeSync(1, report)
process.exit(Number(process.env.STANDIN_EXIT || 0))`,
    )
  })

  afterAll(() => rmSync(scratch, { recursive: true, force: true }))

  async function publish(launcher: string, electron: string, script: string): Promise<void> {
    await publishWindowsPathsFile(launcher, electron, script)
    writeFileSync(launcher, buildWindowsWrapperScript(electron, script))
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

  function run(
    launcher: string,
    args: string,
    extraEnv: Record<string, string> = {},
  ): { status: number | null; stdout: string; stderr: string } {
    // A UTF-8 console, so the launcher's messages can be compared; it must restore this code page.
    // Found through PATH by name, as in a new terminal: a literal %PATH% in the directory name
    // must never be expanded by the command line that starts the launcher.
    const result = spawnSync(
      'cmd.exe',
      ['/d', '/s', '/c', `"chcp 65001 >nul & opencove ${args}"`],
      {
        encoding: 'utf8',
        windowsVerbatimArguments: true,
        env: {
          ...process.env,
          PATH: `${dirname(launcher)};${process.env.PATH}`,
          NODE_OPTIONS: `--require=${preload}`,
          ...extraEnv,
        },
        timeout: 60_000,
      },
    )
    expect(result.error).toBeUndefined()
    return { status: result.status, stdout: result.stdout, stderr: result.stderr }
  }

  it.each(LOCATIONS)(
    'runs the stand-in with its arguments for a script inside a missing app.asar: %s',
    async (_label, name) => {
      const { launcher, electron, root } = install(name)
      const script = join(root, 'app', 'resources', 'app.asar', 'out', 'cli', 'opencove.mjs')
      await publish(launcher, electron, script)

      const result = run(launcher, `ping "two words" it's "say \\"hi\\"" "a&b"`, {
        STANDIN_EXIT: '7',
      })

      expect(result.stderr).not.toContain('CLI entry not found')
      expect(result.status).toBe(7)
      expect(JSON.parse(result.stdout)).toEqual({
        argv: [script, 'ping', 'two words', "it's", 'say "hi"', 'a&b'],
        runAsNode: '1',
      })
    },
  )

  it.each(LOCATIONS)(
    'reports a missing script outside any archive and does not run the stand-in: %s',
    async (_label, name) => {
      const { launcher, electron, root } = install(name)
      const script = join(root, 'app', 'app.asar.bak', 'out', 'cli', 'opencove.mjs')
      await publish(launcher, electron, script)

      const result = run(launcher, 'ping')

      expect(result.status).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain(`[opencove] CLI entry not found: ${script}`)
    },
  )

  it.each(LOCATIONS)(
    'reports a missing executable with the whole path: %s',
    async (_label, name) => {
      const { launcher, root } = install(name)
      const electron = join(root, 'app', 'missing.exe')
      await publish(launcher, electron, join(root, 'app', 'app.asar', 'opencove.mjs'))

      const result = run(launcher, 'ping')

      expect(result.status).toBe(1)
      expect(result.stderr).toContain(`[opencove] OpenCove executable not found: ${electron}`)
    },
  )

  it('runs a script that exists outside an archive', async () => {
    const { launcher, electron, root } = install('plain')
    const script = join(root, 'app', 'opencove.mjs')
    writeFileSync(script, '')
    await publish(launcher, electron, script)

    const result = run(launcher, 'ping')

    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout).argv).toEqual([script, 'ping'])
  })

  it.each([
    ['Act. code page: 850', 'a label with a dot'],
    ['Aktive Codepage: 850.', 'a trailing dot'],
  ] as const)(
    'leaves the code page as it found it on every exit, parsed from %s (%s)',
    async (line, _why) => {
      const fakeBin = join(scratch, `fake-chcp-${line.length}`)
      mkdirSync(fakeBin, { recursive: true })
      copyFileSync(node, join(fakeBin, 'chcp.exe'))
      const log = join(fakeBin, 'chcp.log')
      const exits = [
        ['run', join('app.asar', 'cli.mjs'), 'node.exe', 7],
        ['missing script', join('missing', 'cli.mjs'), 'node.exe', 1],
        ['missing executable', join('app.asar', 'cli.mjs'), 'gone.exe', 1],
      ] as const
      for (const [label, scriptTail, exeName, status] of exits) {
        const { launcher, root } = install('Ünï cødé 日本')
        const electron = join(root, 'app', exeName)
        const script = join(root, 'app', scriptTail)
        await publish(launcher, electron, script)
        writeFileSync(log, '')

        const result = spawnSync('cmd.exe', ['/d', '/s', '/c', '"opencove ping"'], {
          encoding: 'utf8',
          windowsVerbatimArguments: true,
          cwd: fakeBin,
          env: {
            ...process.env,
            PATH: `${dirname(launcher)};${process.env.PATH}`,
            NODE_OPTIONS: `--require=${preload}`,
            STANDIN_EXIT: '7',
            FAKE_CHCP_LINE: line,
            FAKE_CHCP_LOG: log,
          },
          timeout: 60_000,
        })

        expect(result.status, label).toBe(status)
        // The page is switched to UTF-8 to read the sidecar and set back before the launcher ends.
        expect(readFileSync(log, 'utf8').trim().split(/\r?\n/), label).toEqual(['65001', '850'])
      }
    },
  )

  it('runs a script path spelled with .asar/ and forward slashes', async () => {
    const { launcher, electron, root } = install('slash spelling')
    const script = `${join(root, 'app', 'app.asar')}/out/cli/opencove.mjs`
    await publish(launcher, electron, script)

    const result = run(launcher, 'ping')

    expect(result.stderr).not.toContain('CLI entry not found')
    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout).argv).toEqual([win32.normalize(script), 'ping'])
  })

  describe('without a console, under a non-ASCII %LOCALAPPDATA%', () => {
    function runDetached(
      command: string,
      args: string[],
      env: Record<string, string>,
      verbatim: boolean,
    ): Promise<{ status: number | null; report: string }> {
      const reportFile = join(scratch, `report-${Date.now()}-${Math.random()}.json`)
      return new Promise(done => {
        // detached: true starts the process with no console, like Explorer or a service would.
        // A console-less process cannot be trusted with piped stdio, so it reports to a file.
        const child = spawn(command, args, {
          detached: true,
          windowsVerbatimArguments: verbatim,
          env: { ...env, REPORT_FILE: reportFile },
          stdio: 'ignore',
        })
        child.once('close', status => {
          let report = ''
          try {
            report = readFileSync(reportFile, 'utf8')
          } catch {
            // The launcher never reached the stand-in; the empty report says so.
          }
          done({ status, report })
        })
      })
    }

    it.each(['cmd', 'powershell'] as const)(
      'runs from %s with its arguments and exit code, and needs no sidecar',
      async shell => {
        const localAppData = join(scratch, `José Ünï ${shell}`, 'Local')
        const app = join(localAppData, 'app')
        const launcher = join(localAppData, 'OpenCove', 'bin', 'opencove.cmd')
        mkdirSync(dirname(launcher), { recursive: true })
        mkdirSync(app, { recursive: true })
        const electron = join(app, 'node.exe')
        copyFileSync(node, electron)
        const script = join(app, 'resources', 'app.asar', 'out', 'cli', 'opencove.mjs')
        const launcherEnv = { ...process.env, LOCALAPPDATA: localAppData }
        const text = buildWindowsWrapperScript(electron, script, launcherEnv)
        expect(text).toMatch(/^[\u0020-\u007e\r\n]*$/)
        expect(text).toContain('%LOCALAPPDATA%')
        expect(buildWindowsPathsFile(electron, script, launcherEnv)).toBeNull()
        writeFileSync(launcher, text)
        const env = {
          ...launcherEnv,
          PATH: `${dirname(launcher)};${process.env.PATH}`,
          NODE_OPTIONS: `--require=${preload}`,
          STANDIN_EXIT: '7',
        } as Record<string, string>

        const result =
          shell === 'cmd'
            ? await runDetached(
                'cmd.exe',
                ['/d', '/s', '/c', '"opencove ping "two words" "a&b""'],
                env,
                true,
              )
            : await runDetached(
                POWERSHELL,
                [
                  '-NoProfile',
                  '-NonInteractive',
                  '-Command',
                  "& opencove ping 'two words' 'a&b'; exit $LASTEXITCODE",
                ],
                env,
                false,
              )

        expect(result.status, JSON.stringify(result)).toBe(7)
        expect(JSON.parse(result.report || '{}'), JSON.stringify(result)).toEqual({
          argv: [script, 'ping', 'two words', 'a&b'],
          runAsNode: '1',
        })
      },
    )
  })

  it('does not leak ELECTRON_RUN_AS_NODE into the calling shell', async () => {
    const { launcher, electron, root } = install('leak')
    const script = join(root, 'app', 'opencove.mjs')
    writeFileSync(script, '')
    await publish(launcher, electron, script)

    const { ELECTRON_RUN_AS_NODE: _inherited, ...env } = process.env
    const result = spawnSync(
      'cmd.exe',
      ['/d', '/v:on', '/s', '/c', '"call opencove ping >nul & echo [!ELECTRON_RUN_AS_NODE!]"'],
      {
        encoding: 'utf8',
        windowsVerbatimArguments: true,
        env: {
          ...env,
          PATH: `${dirname(launcher)};${env.PATH}`,
          NODE_OPTIONS: `--require=${preload}`,
        },
      },
    )

    expect(result.stdout.trim()).toBe('[!ELECTRON_RUN_AS_NODE!]')
  })
})
