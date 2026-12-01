// @vitest-environment node
// Reviewer-B probes. Everything prints PROBE| lines; assertions are loose on purpose.
import { spawn, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 })
vi.mock('electron', () => ({
  app: { getPath: () => process.env.USERPROFILE ?? '', getAppPath: () => '', isPackaged: true },
}))

const mod = await import('../../../src/app/main/cli/cliPathInstaller')
const isWindows = process.platform === 'win32'
const SYS = process.env.SystemRoot ?? 'C:\\Windows'
const POWERSHELL = join(SYS, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

const log = (name: string, value: unknown): void =>
  console.log(`PROBE|${name}|${typeof value === 'string' ? value : JSON.stringify(value)}`)

function run(file: string, args: string[], env: Record<string, string> = {}, verbatim = false) {
  const r = spawnSync(file, args, {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 90_000,
    windowsVerbatimArguments: verbatim,
  })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error?.message }
}
const ps = (script: string, env: Record<string, string> = {}, extra: string[] = []) =>
  run(
    POWERSHELL,
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      ...extra,
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    env,
  )

const SEED = String.raw`
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
$key.DeleteValue($env:T_NAME, $false)
if ($env:T_KIND -eq 'DWord') { $key.SetValue($env:T_NAME, 5, [Microsoft.Win32.RegistryValueKind]::DWord) }
elseif ($env:T_KIND -ne 'none') { $key.SetValue($env:T_NAME, $env:T_VALUE, [Microsoft.Win32.RegistryValueKind]$env:T_KIND) }
`
const READ = String.raw`
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
$raw = $key.GetValue($env:T_NAME, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
if ($null -eq $raw) { 'none'; '' } else { $key.GetValueKind($env:T_NAME).ToString(); [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$raw)) }
`
const seed = (name: string, kind: string, value = '') =>
  ps(SEED, { T_NAME: name, T_KIND: kind, T_VALUE: value })
const read = (name: string) => {
  const [kind, enc] = ps(READ, { T_NAME: name }).stdout.trim().split(/\r?\n/)
  return { kind, value: kind === 'none' ? null : Buffer.from(enc ?? '', 'base64').toString() }
}

const names: string[] = []
const scratchName = (tag: string) => {
  const n = `OPENCOVE_REVB_${tag}_${process.pid}`
  names.push(n)
  return n
}
let originalPath: { kind: string; value: string | null } | null = null
afterAll(() => {
  for (const n of names) seed(n, 'none')
  if (originalPath) {
    if (originalPath.value === null) seed('Path', 'none')
    else seed('Path', originalPath.kind, originalPath.value)
  }
})

describe.runIf(isWindows)('review B: PATH script', () => {
  it('long, spaced, empty entries, bad type, CLM', async () => {
    // a. long value
    {
      const n = scratchName('long')
      const entries = Array.from({ length: 70 }, (_, i) => `C:\\Very Long Directory Name Number ${String(i).padStart(3, '0')}\\with\\some\\depth\\bin`)
      const orig = entries.join(';')
      seed(n, 'ExpandString', orig)
      const target = 'C:\\Users\\x\\AppData\\Local\\OpenCove\\bin'
      await mod.updateWindowsUserPath(target, 'add', n)
      const after = read(n)
      await mod.updateWindowsUserPath(target, 'remove', n)
      const back = read(n)
      log('P1a long', { origLen: orig.length, afterLen: after.value?.length, kind: after.kind, appended: after.value === `${orig};${target}`, restored: back.value === orig })
      // single entry longer than 2047
      const big = 'C:\\' + 'd'.repeat(2500) + '\\bin'
      seed(n, 'ExpandString', big)
      await mod.updateWindowsUserPath(target, 'add', n)
      log('P1a single 2500-char entry kept', read(n).value === `${big};${target}`)
    }
    // b. surrounding spaces
    {
      const n = scratchName('sp')
      seed(n, 'ExpandString', ' C:\\a ;  C:\\b ; ')
      await mod.updateWindowsUserPath('C:\\a', 'add', n)
      log('P1b add present-with-spaces (expect unchanged)', read(n))
      await mod.updateWindowsUserPath('C:\\new', 'add', n)
      log('P1b add new', read(n))
      await mod.updateWindowsUserPath('C:\\a', 'remove', n)
      log('P1b remove spaced entry', read(n))
    }
    // c. empties
    {
      const n = scratchName('em')
      seed(n, 'ExpandString', ';;C:\\a;;C:\\b;')
      await mod.updateWindowsUserPath('C:\\new', 'add', n)
      log('P1c empties on add', read(n))
    }
    // d. unsupported value type: what does the log / error hold
    {
      const n = scratchName('dw')
      seed(n, 'DWord')
      const errors: string[] = []
      const orig = console.error
      console.error = (...a: unknown[]) => errors.push(a.join(' '))
      let thrown: unknown
      try {
        await mod.updateWindowsUserPath('C:\\t', 'add', n)
      } catch (e) {
        thrown = e
      }
      console.error = orig
      log('P1d thrown', JSON.stringify(thrown, Object.getOwnPropertyNames(thrown as object)))
      log('P1d console.error', errors.join('\n----\n'))
    }
    // d2. a deliberately broken run: invalid action through the same seam is impossible, so call with empty target
    {
      const n = scratchName('bad')
      const errors: string[] = []
      const orig = console.error
      console.error = (...a: unknown[]) => errors.push(a.join(' '))
      try {
        await mod.updateWindowsUserPath('', 'add', n)
      } catch {
        /* expected */
      }
      console.error = orig
      log('P1d2 empty target error log', errors.join('\n----\n'))
    }
    // f. constrained language mode, new script vs. the base's [Environment] accessors
    {
      const src = readFileSync(join(process.cwd(), 'src/app/main/cli/cliPathInstaller.ts'), 'utf8')
      const m = /WINDOWS_USER_PATH_SCRIPT = String\.raw`([\s\S]*?)`\n\nfunction describeExecFailure/.exec(src)
      const script = m?.[1] ?? ''
      log('P1f script extracted', script.length)
      const baseLike = String.raw`
$ErrorActionPreference = 'Stop'
$target = $env:OPENCOVE_PATH_TARGET
$current = [Environment]::GetEnvironmentVariable($env:OPENCOVE_PATH_VARIABLE, 'User')
if ($null -eq $current) { $current = '' }
$segments = @($current -split ';' | Where-Object { $_.Trim().Length -gt 0 })
$normalizedTarget = $target.TrimEnd('\', '/').ToLowerInvariant()
$nextSegments = @()
foreach ($segment in $segments) { if ($segment.TrimEnd('\', '/').ToLowerInvariant() -ne $normalizedTarget) { $nextSegments += $segment } }
$nextSegments += $target
[Environment]::SetEnvironmentVariable($env:OPENCOVE_PATH_VARIABLE, ($nextSegments -join ';'), 'User')
`
      const CLM = "$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'\n"
      for (const [label, body] of [['new', script], ['base-like', baseLike]] as const) {
        for (const [mode, prefix, extraEnv] of [
          ['session-CLM', CLM, {}],
          ['__PSLockdownPolicy=4', '', { __PSLockdownPolicy: '4' }],
        ] as const) {
          const n = scratchName(`clm${label}${mode.length}`)
          seed(n, 'ExpandString', 'C:\\a')
          const r = ps(`${prefix}$m = $ExecutionContext.SessionState.LanguageMode; "mode=$m"\n${body}`, {
            OPENCOVE_PATH_VARIABLE: n,
            OPENCOVE_PATH_TARGET: 'C:\\t',
            OPENCOVE_PATH_ACTION: 'add',
            ...extraEnv,
          })
          log(`P1f CLM ${label} ${mode}`, { status: r.status, stdout: r.stdout.trim(), stderr: r.stderr.slice(0, 500), after: read(n) })
        }
      }
    }
  })
})

// ---------------------------------------------------------------- launcher
const LOCS = [
  ['ascii', 'Open Cove'],
  ['non-ascii', 'Jos\u00e9 \u00dcn\u00ef \u65e5\u672c'],
] as const

describe.runIf(isWindows)('review B: launcher', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'revb-'))
  const preload = join(scratch, 'preload.cjs')
  writeFileSync(
    preload,
    `process.stdout.write(JSON.stringify({ argv: process.argv.slice(1), runAsNode: process.env.ELECTRON_RUN_AS_NODE }))
process.exit(Number(process.env.STANDIN_EXIT || 0))`,
  )
  const fakebin = join(scratch, 'fakebin')
  mkdirSync(fakebin)
  writeFileSync(
    join(fakebin, 'chcp.cmd'),
    `@echo off\r\nif "%~1"=="" (\r\n  echo %FAKE_CHCP_TEXT%\r\n  exit /b 0\r\n)\r\n>>"%FAKE_CHCP_LOG%" echo arg=%~1\r\n"%SystemRoot%\\System32\\chcp.com" %*\r\n`,
  )

  async function setup(label: string, name: string, script?: string) {
    const root = join(scratch, `${label}-${Math.random().toString(36).slice(2, 6)}`, name)
    mkdirSync(join(root, 'bin'), { recursive: true })
    mkdirSync(join(root, 'app'), { recursive: true })
    const electron = join(root, 'app', 'node.exe')
    copyFileSync(process.execPath, electron)
    const cli = script ?? join(root, 'app', 'resources', 'app.asar', 'out', 'cli', 'opencove.mjs')
    const launcher = join(root, 'bin', 'opencove.cmd')
    await mod.publishWindowsPathsFile(launcher, electron, cli)
    writeFileSync(launcher, mod.buildWindowsWrapperScript(electron, cli))
    return { launcher, electron, cli, root }
  }
  const envFor = (launcher: string, extra: Record<string, string> = {}) => ({
    PATH: `${dirname(launcher)};${process.env.PATH}`,
    NODE_OPTIONS: `--require=${preload}`,
    ...extra,
  })
  const brief = (r: ReturnType<typeof run>) => ({
    status: r.status,
    out: r.stdout.replace(/\r?\n/g, '\\n').slice(0, 400),
    err: r.stderr.replace(/\r?\n/g, '\\n').slice(0, 300),
    error: r.error,
  })

  it('code page matrix, restore, localised chcp', async () => {
    for (const [label, name] of LOCS) {
      const { launcher, cli } = await setup('cp', name)
      for (const cp of ['437', '850', '932', '936', '866', '65001']) {
        const r = run('cmd.exe', ['/d', '/s', '/c', `"chcp ${cp} >nul & opencove ping "two words" & ${SYS}\\System32\\chcp.com"`], envFor(launcher, { STANDIN_EXIT: '3' }), true)
        let ok = false
        try {
          ok = JSON.parse(r.stdout.split('\n')[0]).argv[0] === cli
        } catch { /* not JSON */ }
        log(`P2 cp ${label} ${cp}`, { ...brief(r), argvOk: ok })
      }
      // localised chcp output and restore argument
      for (const text of ['Aktive Codepage: 850.', 'Page de codes active : 850', 'Active code page: 437']) {
        const fl = join(scratch, `fake-${Math.random().toString(36).slice(2, 6)}.log`)
        const r = run('cmd.exe', ['/d', '/s', '/c', '"opencove ping"'], {
          ...envFor(launcher, { STANDIN_EXIT: '0' }),
          PATH: `${fakebin};${dirname(launcher)};${process.env.PATH}`,
          FAKE_CHCP_TEXT: text,
          FAKE_CHCP_LOG: fl,
        }, true)
        log(`P2 fake chcp ${label} "${text}"`, { ...brief(r), calls: existsSync(fl) ? readFileSync(fl, 'utf8').trim().replace(/\r?\n/g, ',') : 'none' })
      }
    }
  })

  it('shells, exit codes, arguments, call from batch', async () => {
    for (const [label, name] of LOCS) {
      const { launcher } = await setup('sh', name)
      const env = envFor(launcher, { STANDIN_EXIT: '7' })
      log(`P3 cmd ${label}`, brief(run('cmd.exe', ['/d', '/s', '/c', `"opencove ping "a b" "x&y" "p^q" "r!s" "100%" & call echo EXIT=%^errorlevel%"`], env, true)))
      const pwshExe = [join(process.env['ProgramFiles'] ?? '', 'PowerShell', '7', 'pwsh.exe')].find(existsSync)
      for (const [shell, exe] of [['winps', POWERSHELL], ['pwsh', pwshExe]] as const) {
        if (!exe) continue
        const r = run(exe, ['-NoProfile', '-Command', `opencove ping 'two words' "a&b" 'p^q' 'r!s'; "EXIT=$LASTEXITCODE"`], env)
        log(`P3 ${shell} ${label}`, brief(r))
      }
      const bash = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe'].find(existsSync)
      if (bash) {
        log(`P3 gitbash ${label} opencove`, brief(run(bash, ['-c', 'opencove ping "two words"; echo EXIT=$?'], env)))
        log(`P3 gitbash ${label} opencove.cmd`, brief(run(bash, ['-c', 'opencove.cmd ping "two words"; echo EXIT=$?'], env)))
      } else log('P3 gitbash', 'bash not found')
      const caller = join(scratch, `caller-${label}.cmd`)
      writeFileSync(caller, [
        '@echo off', 'setlocal enabledelayedexpansion',
        'call opencove ping "w!x!y" "a b"', 'echo EXIT1=%errorlevel%',
        'echo LEAK=[%ELECTRON_BIN%][%CLI_SCRIPT%][%OPENCOVE_CODE_PAGE%][%ELECTRON_RUN_AS_NODE%]',
        'call opencove ping', 'if errorlevel 7 (echo IFERR7) else (echo IFERR-lt7)',
        'opencove ping', 'echo NOT-REACHED-IF-NO-CALL?',
      ].join('\r\n'))
      log(`P3 batch ${label}`, brief(run('cmd.exe', ['/d', '/c', caller], env)))
    }
  })

  it('no console, hidden console, missing sidecar', async () => {
    for (const [label, name] of LOCS) {
      const { launcher } = await setup('nc', name)
      const out = join(scratch, `nc-${label}.txt`)
      const exit = await new Promise<number | null>(resolveExit => {
        const child = spawn('cmd.exe', ['/d', '/s', '/c', `"opencove ping > "${out}" 2>&1"`], {
          detached: true,
          stdio: 'ignore',
          windowsVerbatimArguments: true,
          env: { ...process.env, ...envFor(launcher) },
        })
        child.on('exit', c => resolveExit(c))
        child.on('error', () => resolveExit(-1))
      })
      log(`P4 detached/no-console ${label}`, { exit, out: existsSync(out) ? readFileSync(out, 'utf8').replace(/\r?\n/g, '\\n').slice(0, 400) : 'no output file' })
      const hidden = await new Promise<{ code: number | null; out: string }>(resolveExit => {
        let buf = ''
        const child = spawn('cmd.exe', ['/d', '/s', '/c', '"opencove ping"'], { windowsHide: true, windowsVerbatimArguments: true, env: { ...process.env, ...envFor(launcher) } })
        child.stdout.on('data', d => (buf += d))
        child.stderr.on('data', d => (buf += d))
        child.on('exit', code => resolveExit({ code, out: buf.replace(/\r?\n/g, '\\n').slice(0, 300) }))
      })
      log(`P4 windowsHide pipes ${label}`, hidden)
    }
    const { launcher } = await setup('ms', LOCS[1][1])
    rmSync2(`${launcher}.paths`)
    log('P4 missing sidecar', brief(run('cmd.exe', ['/d', '/s', '/c', '"opencove ping"'], envFor(launcher), true)))
  })
})

function rmSync2(p: string): void {
  try {
    rmSync(p, { force: true })
  } catch {
    /* ignore */
  }
}

// --------------------------------------------------- end to end on the real Path
describe.runIf(isWindows)('review B: install, reinstall, uninstall against the real HKCU Path', () => {
  it('lifecycle', async () => {
    originalPath = read('Path')
    log('P5 original Path', originalPath)
    const seedValue = 'C:\\Windows\\System32;%USERPROFILE%\\tools;;D:\\Keep Me\\bin;'
    seed('Path', 'ExpandString', seedValue)
    const base = mkdtempSync(join(tmpdir(), 'revb-e2e-'))
    const localAppData = join(base, 'Jos\u00e9 LocalAppData')
    process.env.LOCALAPPDATA = localAppData
    const launcherPath = join(localAppData, 'OpenCove', 'bin', 'opencove.cmd')
    const preload = join(base, 'preload.cjs')
    writeFileSync(preload, `process.stdout.write(JSON.stringify({ argv: process.argv.slice(1) }))`)
    const origExec = Object.getOwnPropertyDescriptor(process, 'execPath')!
    const newTerminal = (): string => {
      // what a new terminal sees: the registry Path expanded, as Explorer would hand it down
      const r = ps(
        String.raw`$k=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment'); $v=[Environment]::ExpandEnvironmentVariables($k.GetValue('Path')); $env:PATH = "$v;$env:SystemRoot\System32"; $env:NODE_OPTIONS = '--require=' + $env:T_PRELOAD; cmd.exe /d /c "opencove ping & echo EXIT=%errorlevel%"`,
        { T_PRELOAD: preload },
      )
      return `${r.status}|${r.stdout.replace(/\r?\n/g, '\\n').slice(0, 300)}|${r.stderr.slice(0, 200)}`
    }
    const exists = (p: string) => existsSync(p)
    try {
      for (const dir of ['Plain', 'Jos\u00e9 \u00dcn\u00ef', 'Plain', 'Jos\u00e9 \u00dcn\u00ef']) {
        const exeDir = join(base, dir)
        mkdirSync(exeDir, { recursive: true })
        const exe = join(exeDir, 'Electron.exe')
        copyFileSync(process.execPath, exe)
        Object.defineProperty(process, 'execPath', { configurable: true, value: exe })
        const res = join(exeDir, 'resources')
        mkdirSync(join(res, 'app.asar', 'out', 'cli'), { recursive: true })
        writeFileSync(join(res, 'app.asar', 'out', 'cli', 'opencove.mjs'), '')
        Object.defineProperty(process, 'resourcesPath', { configurable: true, value: res })
        const st = await mod.installCliToPath()
        log(`P5 install ${dir}`, { st, sidecar: exists(`${launcherPath}.paths`), path: read('Path'), health: await mod.resolveCliPathStatus(), newTerminal: newTerminal() })
      }
      const un = await mod.uninstallCliFromPath()
      log('P5 uninstall', { un, launcher: exists(launcherPath), sidecar: exists(`${launcherPath}.paths`), path: read('Path'), seedValue })
      const un2 = await mod.uninstallCliFromPath()
      log('P5 second uninstall', un2)
    } finally {
      Object.defineProperty(process, 'execPath', origExec)
    }
  })
})
