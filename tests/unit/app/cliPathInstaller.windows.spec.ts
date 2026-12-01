// @vitest-environment node
// Reviewer-B probes, push 3.
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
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
  const r = spawnSync(file, args, { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 90_000, windowsVerbatimArguments: verbatim })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error?.message }
}
const ps = (script: string, env: Record<string, string> = {}, extra: string[] = []) =>
  run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', ...extra, '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], env)
const one = (s: string) => s.replace(/\r?\n/g, '\\n').slice(0, 700)
const SEED = String.raw`
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
$key.DeleteValue($env:T_NAME, $false)
if ($env:T_KIND -eq 'DWord') { $key.SetValue($env:T_NAME, 5, [Microsoft.Win32.RegistryValueKind]::DWord) }
`
const names: string[] = []
afterAll(() => { for (const n of names) ps(SEED, { T_NAME: n, T_KIND: 'none' }) })

describe.runIf(isWindows)('review B 3: CLIXML workaround', () => {
  it('try/catch with [Console]::Error gives plain text', () => {
    const src = readFileSync(join(process.cwd(), 'src/app/main/cli/cliPathInstaller.ts'), 'utf8')
    const script = /WINDOWS_USER_PATH_SCRIPT = String\.raw`([\s\S]*?)`\n\nfunction describeExecFailure/.exec(src)?.[1] ?? ''
    const n = `OPENCOVE_REVB3_dw_${process.pid}`
    names.push(n)
    ps(SEED, { T_NAME: n, T_KIND: 'DWord' })
    const env = { OPENCOVE_PATH_VARIABLE: n, OPENCOVE_PATH_TARGET: 'C:\\t', OPENCOVE_PATH_ACTION: 'add' }
    const wrapped = `try {\n${script}\n} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`
    const r = ps(wrapped, env)
    log('P11 wrapped failing run', { status: r.status, stderr: one(r.stderr) })
    const r2 = ps(`$ErrorActionPreference='Stop'\n${script}`, env, ['-OutputFormat', 'Text', '-InputFormat', 'None'])
    log('P11 -InputFormat None -OutputFormat Text', { status: r2.status, stderr: one(r2.stderr).slice(0, 200) })
  })
})

describe.runIf(isWindows)('review B 3: launcher with no console, against the base launcher', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'revb3-'))
  const preload = join(scratch, 'preload.cjs')
  writeFileSync(preload, `process.stdout.write(JSON.stringify({ argv: process.argv.slice(1) }) + '\\n')\nprocess.exit(Number(process.env.STANDIN_EXIT || 0))`)
  const baseLauncher = (exe: string, cli: string) => {
    const e = exe.replace(/%/g, '%%'), c = cli.replace(/%/g, '%%')
    return `@echo off
rem __OPENCOVE_CLI_WRAPPER__
rem OPENCOVE_INSTALL_OWNER=desktop
rem OPENCOVE_WRAPPER_KIND=runtime
rem OPENCOVE_ELECTRON_BIN=${e}
rem OPENCOVE_CLI_SCRIPT=${c}

set "ELECTRON_BIN=${e}"
set "CLI_SCRIPT=${c}"

if not exist "%ELECTRON_BIN%" (
  echo [opencove] OpenCove executable not found: %ELECTRON_BIN% 1>&2
  exit /b 1
)

echo "%CLI_SCRIPT%" | findstr /i /c:".asar\\" /c:".asar/" >nul
if errorlevel 1 (
  if not exist "%CLI_SCRIPT%" (
    echo [opencove] CLI entry not found: %CLI_SCRIPT% 1>&2
    exit /b 1
  )
)

set "ELECTRON_RUN_AS_NODE=1"
"%ELECTRON_BIN%" "%CLI_SCRIPT%" %*
exit /b %ERRORLEVEL%
`
  }

  it('detached and attached, five launchers', async () => {
    const variants: Array<[string, string, (root: string, exe: string, cli: string, launcher: string) => Promise<string>]> = [
      ['hello.cmd', 'Open Cove', async (_r, _e, _c, l) => { writeFileSync(l, '@echo off\r\necho hello\r\n'); return 'opencove' }],
      ['direct node', 'Open Cove', async (_r, e, c) => `"${e}" "${c}"`],
      ['new ascii', 'Open Cove', async (_r, e, c, l) => { await mod.publishWindowsPathsFile(l, e, c); writeFileSync(l, mod.buildWindowsWrapperScript(e, c)); return 'opencove' }],
      ['new non-ascii', 'Jos\u00e9 \u00dcn\u00ef', async (_r, e, c, l) => { await mod.publishWindowsPathsFile(l, e, c); writeFileSync(l, mod.buildWindowsWrapperScript(e, c)); return 'opencove' }],
      ['base ascii', 'Open Cove', async (_r, e, c, l) => { writeFileSync(l, baseLauncher(e, c)); return 'opencove' }],
    ]
    for (const [label, dir, make] of variants) {
      const root = join(scratch, `v-${Math.random().toString(36).slice(2, 6)}`, dir)
      mkdirSync(join(root, 'bin'), { recursive: true }); mkdirSync(join(root, 'app'), { recursive: true })
      const exe = join(root, 'app', 'node.exe'); copyFileSync(process.execPath, exe)
      const cli = join(root, 'app', 'opencove.mjs'); writeFileSync(cli, '')
      const launcher = join(root, 'bin', 'opencove.cmd')
      const invoke = await make(root, exe, cli, launcher)
      for (const mode of ['detached', 'attached'] as const) {
        const out = join(scratch, `o-${Math.random().toString(36).slice(2, 6)}.txt`)
        const bat = out + '.cmd'
        writeFileSync(bat, ['@echo off', `echo START> "${out}"`, `call ${invoke} ping >> "${out}" 2>&1`, `echo EXIT=%errorlevel% >> "${out}"`, `chcp >> "${out}" 2>&1`].join('\r\n'))
        const code = await new Promise<number | null>(done => {
          const child = spawn('cmd.exe', ['/d', '/c', bat], { detached: mode === 'detached', stdio: 'ignore', env: { ...process.env, PATH: `${dirname(launcher)};${process.env.PATH}`, NODE_OPTIONS: `--require=${preload}`, STANDIN_EXIT: '5' } })
          child.on('exit', c => done(c)); child.on('error', () => done(-1))
        })
        log(`P12 ${mode} ${label}`, { code, out: existsSync(out) ? one(readFileSync(out, 'utf8')) : 'none' })
      }
    }
  })
})

describe.runIf(isWindows)('review B 3: app-update repair of a legacy launcher on real NTFS', () => {
  it('replaces the legacy launcher and the new one runs', async () => {
    const base = mkdtempSync(join(tmpdir(), 'revb3-rep-'))
    process.env.LOCALAPPDATA = join(base, 'LocalAppData')
    const origExec = Object.getOwnPropertyDescriptor(process, 'execPath')!
    try {
      for (const dir of ['Plain App', 'Jos\u00e9 App']) {
        const exeDir = join(base, dir)
        mkdirSync(exeDir, { recursive: true })
        const exe = join(exeDir, 'Electron.exe'); copyFileSync(process.execPath, exe)
        Object.defineProperty(process, 'execPath', { configurable: true, value: exe })
        const res = join(exeDir, 'resources')
        mkdirSync(join(res, 'app.asar', 'out', 'cli'), { recursive: true })
        const cli = join(res, 'app.asar', 'out', 'cli', 'opencove.mjs'); writeFileSync(cli, '')
        Object.defineProperty(process, 'resourcesPath', { configurable: true, value: res })
        const legacy = resolve(dirname(cli), '../../src/app/cli/opencove.mjs')
        const launcher = join(process.env.LOCALAPPDATA!, 'OpenCove', 'bin', 'opencove.cmd')
        mkdirSync(dirname(launcher), { recursive: true })
        writeFileSync(launcher, ['rem __OPENCOVE_CLI_WRAPPER__', 'rem OPENCOVE_INSTALL_OWNER=desktop', 'rem OPENCOVE_WRAPPER_KIND=runtime', `rem OPENCOVE_ELECTRON_BIN=${exe.replace(/%/g, '%%')}`, `rem OPENCOVE_CLI_SCRIPT=${legacy.replace(/%/g, '%%')}`, ''].join('\r\n'))
        const before = await mod.resolveCliPathStatus()
        await mod.repairLegacyCliLaunchers()
        const after = await mod.resolveCliPathStatus()
        const preload = join(base, 'p.cjs'); writeFileSync(preload, `process.stdout.write(JSON.stringify(process.argv.slice(1)))`)
        const r = run('cmd.exe', ['/d', '/c', 'opencove ping'], { PATH: `${dirname(launcher)};${process.env.PATH}`, NODE_OPTIONS: `--require=${preload}` })
        log(`P13 repair ${dir}`, { before, after, sidecar: existsSync(`${launcher}.paths`), tmpLeft: existsSync(dirname(launcher)) && require_ls(dirname(launcher)), run: { status: r.status, out: one(r.stdout), err: one(r.stderr) } })
        await mod.uninstallCliFromPath().catch(e => log('P13 uninstall threw', String(e)))
      }
    } finally {
      Object.defineProperty(process, 'execPath', origExec)
    }
  })
})

import { readdirSync } from 'node:fs'
function require_ls(d: string): string[] { return readdirSync(d) }
