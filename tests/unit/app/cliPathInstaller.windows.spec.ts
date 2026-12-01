// @vitest-environment node
// Reviewer-B probes, push 2. Everything prints PROBE| lines; assertions are loose on purpose.
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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
elseif ($env:T_KIND -ne 'none') { $key.SetValue($env:T_NAME, $env:T_VALUE, [Microsoft.Win32.RegistryValueKind]$env:T_KIND) }
`
const READ = String.raw`
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
$raw = $key.GetValue($env:T_NAME, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
if ($null -eq $raw) { 'none'; '' } else { $key.GetValueKind($env:T_NAME).ToString(); [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$raw)) }
`
const seed = (name: string, kind: string, value = '') => ps(SEED, { T_NAME: name, T_KIND: kind, T_VALUE: value })
const read = (name: string) => {
  const [kind, enc] = ps(READ, { T_NAME: name }).stdout.trim().split(/\r?\n/)
  return { kind, value: kind === 'none' ? null : Buffer.from(enc ?? '', 'base64').toString() }
}
const names: string[] = []
const scratchName = (tag: string) => { const n = `OPENCOVE_REVB2_${tag}_${process.pid}`; names.push(n); return n }
afterAll(() => {
  for (const n of names) seed(n, 'none')
  ps(String.raw`Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Command Processor' -Name DelayedExpansion -ErrorAction SilentlyContinue`)
})

describe.runIf(isWindows)('review B 2: PATH script', () => {
  it('quoted and 8.3 duplicates; CLIXML vs -OutputFormat Text', async () => {
    {
      const n = scratchName('q')
      seed(n, 'ExpandString', '"C:\\Program Files\\t";C:\\PROGRA~1\\u;C:/fwd/slash')
      await mod.updateWindowsUserPath('C:\\Program Files\\t', 'add', n)
      await mod.updateWindowsUserPath('C:\\Program Files\\u', 'add', n)
      await mod.updateWindowsUserPath('C:\\fwd\\slash', 'add', n)
      log('P6 quoted/8.3/forward-slash spellings of the target (duplicates if appended)', read(n))
    }
    {
      const src = readFileSync(join(process.cwd(), 'src/app/main/cli/cliPathInstaller.ts'), 'utf8')
      const script = /WINDOWS_USER_PATH_SCRIPT = String\.raw`([\s\S]*?)`\n\nfunction describeExecFailure/.exec(src)?.[1] ?? ''
      const n = scratchName('dw')
      seed(n, 'DWord')
      const env = { OPENCOVE_PATH_VARIABLE: n, OPENCOVE_PATH_TARGET: 'C:\\t', OPENCOVE_PATH_ACTION: 'add' }
      for (const [label, extra] of [['default', []], ['-OutputFormat Text', ['-OutputFormat', 'Text']]] as const) {
        const r = ps(script, env, [...extra])
        log(`P7 failing run stderr, ${label}`, { status: r.status, stderr: one(r.stderr) })
      }
    }
  })
})

describe.runIf(isWindows)('review B 2: launcher', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'revb2-'))
  const preload = join(scratch, 'preload.cjs')
  writeFileSync(preload, `process.stdout.write(JSON.stringify({ argv: process.argv.slice(1), runAsNode: process.env.ELECTRON_RUN_AS_NODE }) + '\\n')\nprocess.exit(Number(process.env.STANDIN_EXIT || 0))`)

  async function setup(label: string, name: string) {
    const root = join(scratch, `${label}-${Math.random().toString(36).slice(2, 6)}`, name)
    mkdirSync(join(root, 'bin'), { recursive: true })
    mkdirSync(join(root, 'app'), { recursive: true })
    const electron = join(root, 'app', 'node.exe')
    copyFileSync(process.execPath, electron)
    const cli = join(root, 'app', 'resources', 'app.asar', 'out', 'cli', 'opencove.mjs')
    const launcher = join(root, 'bin', 'opencove.cmd')
    await mod.publishWindowsPathsFile(launcher, electron, cli)
    writeFileSync(launcher, mod.buildWindowsWrapperScript(electron, cli))
    return { launcher, electron, cli, root }
  }
  const envFor = (launcher: string, extra: Record<string, string> = {}) => ({
    PATH: `${dirname(launcher)};${process.env.PATH}`, NODE_OPTIONS: `--require=${preload}`, ...extra,
  })

  it('chcp parse expression over localised outputs (the production line, only the command swapped)', async () => {
    const launcher = mod.buildWindowsWrapperScript('C:\\x\\é.exe', 'C:\\x\\app.asar\\c.mjs')
    const line = launcher.split('\n').find(l => l.startsWith('for /f "tokens=2 delims=:."')) ?? ''
    log('P8 production line', line)
    const texts = [
      'Active code page: 437', 'Aktive Codepage: 850.', 'Page de codes active : 850', 'Pagina di codice attiva: 850',
      'Aktiv kodsida: 850', 'Etkin kod sayfasi: 857', 'Aktywna strona kodowa: 852', 'Actieve codetabel: 850',
      'Act. code page: 850', 'Codepage (actief): 850.', 'Code page: 65001 (UTF-8)',
    ]
    for (const t of texts) {
      const swapped = line.replace("('chcp')", `('echo ${t}')`)
      const f = join(scratch, `parse-${Math.random().toString(36).slice(2, 6)}.cmd`)
      writeFileSync(f, ['@echo off', swapped, 'echo [%OPENCOVE_CODE_PAGE%]'].join('\r\n'))
      const r = run('cmd.exe', ['/d', '/c', f])
      log(`P8 "${t}"`, one(r.stdout))
    }
  })

  it('no console (DETACHED_PROCESS) with ASCII and non-ASCII locations', async () => {
    for (const [label, name] of [['ascii', 'Open Cove'], ['non-ascii', 'Jos\u00e9 \u00dcn\u00ef']] as const) {
      const { launcher } = await setup('dt', name)
      const out = join(scratch, `dt-${label}.txt`)
      const bat = join(scratch, `dt-${label}.cmd`)
      writeFileSync(bat, ['@echo off', `echo START> "${out}"`, `call opencove ping >> "${out}" 2>&1`, `echo EXIT=%errorlevel%>> "${out}"`].join('\r\n'))
      for (const [mode, opts] of [['detached', { detached: true }], ['attached-pipes', {}]] as const) {
        const code = await new Promise<number | null>(done => {
          const child = spawn('cmd.exe', ['/d', '/c', bat], { ...opts, stdio: 'ignore', env: { ...process.env, ...envFor(launcher, { STANDIN_EXIT: '5' }) } })
          child.on('exit', c => done(c)); child.on('error', () => done(-1))
        })
        log(`P9 ${mode} ${label}`, { code, out: existsSync(out) ? one(readFileSync(out, 'utf8')) : 'none' })
        try { writeFileSync(out, '') } catch { /* ignore */ }
      }
    }
  })

  it('HKCU DelayedExpansion=1 as the user default', async () => {
    ps(String.raw`New-Item -Path 'HKCU:\Software\Microsoft\Command Processor' -Force | Out-Null; New-ItemProperty -Path 'HKCU:\Software\Microsoft\Command Processor' -Name DelayedExpansion -Value 1 -PropertyType DWord -Force | Out-Null`)
    for (const name of ['wow!name', 'Jos\u00e9 !x! ^caret (x86) & Co']) {
      const { launcher, cli } = await setup('de', name)
      const r = run('cmd.exe', ['/c', 'opencove ping "a!b!c" "100%"'], envFor(launcher, { STANDIN_EXIT: '4' }), true)
      let ok = false
      try { ok = JSON.parse(r.stdout.split('\n')[0]).argv[0] === cli } catch { /* ignore */ }
      log(`P10 delayed-expansion default, ${name}`, { status: r.status, ok, out: one(r.stdout), err: one(r.stderr) })
    }
  })
})
