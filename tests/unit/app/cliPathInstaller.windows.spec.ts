// @vitest-environment node
// Review driver (experiment only): runs the original Windows spec once per mutation of the
// production file, each on its own copy, then runs extra probes against the real production file.
import { spawnSync } from 'node:child_process'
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
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '', getAppPath: () => '', isPackaged: true },
}))

const { buildWindowsWrapperScript, publishWindowsPathsFile } =
  await import('../../../src/app/main/cli/cliPathInstaller')

const isWindows = process.platform === 'win32'
const SRC = 'src/app/main/cli/cliPathInstaller.ts'
const ORIG_SPEC = 'tests/unit/app/p2.tpl.txt'
const IMPORT = "'../../../src/app/main/cli/cliPathInstaller'"

type Mutation = { id: string; why: string; edits: Array<[string, string]> }

const RESTORE = "sidecar ? 'chcp %OPENCOVE_CODE_PAGE% >nul\\n' : ''"
const MUTATIONS: Mutation[] = [
  { id: 'N0-none', why: 'control: production, restore test', edits: [] },
  { id: 'N7-no-restore', why: 'no code-page restore anywhere', edits: [[RESTORE, "''"]] },
  {
    id: 'N14-noscript-only',
    why: 'restore dropped on the missing-script exit only',
    edits: [['echo [opencove] CLI entry not found: !CLI_SCRIPT! 1>&2\n${restoreCodePage}exit /b 1', 'echo [opencove] CLI entry not found: !CLI_SCRIPT! 1>&2\nexit /b 1']],
  },
  {
    id: 'N15-noelectron-only',
    why: 'restore dropped on the missing-executable exit only',
    edits: [['echo [opencove] OpenCove executable not found: !ELECTRON_BIN! 1>&2\n${restoreCodePage}exit /b 1', 'echo [opencove] OpenCove executable not found: !ELECTRON_BIN! 1>&2\nexit /b 1']],
  },
  {
    id: 'N16-run-only',
    why: 'restore dropped before running the CLI only',
    edits: [[':opencove_run\n${restoreCodePage}set', ':opencove_run\nset']],
  },
  {
    id: 'N17-delims',
    why: 'chcp parse without the dot delimiter',
    edits: [['tokens=2 delims=:."', 'tokens=2 delims=:"']],
  },
]

function mutate(source: string, m: Mutation): string {
  let out = source
  for (const [from, to] of m.edits) {
    const parts = out.split(from)
    if (parts.length !== 2) {
      throw new Error(`${m.id}: pattern found ${parts.length - 1} times: ${from.slice(0, 60)}`)
    }
    out = parts.join(to)
  }
  return out
}

describe('review mutation patterns', () => {
  it('every pattern occurs exactly once in the production file', () => {
    const base = readFileSync(SRC, 'utf8')
    for (const m of MUTATIONS) expect(mutate(base, m).length).toBeGreaterThan(0)
  })
})

describe.runIf(isWindows)('review mutations on the Windows spec', () => {
  const base = readFileSync(SRC, 'utf8')
  const spec = readFileSync(ORIG_SPEC, 'utf8')
  for (const m of MUTATIONS) {
    it(
      `${m.id}: ${m.why}`,
      () => {
        const mod = `cliPathInstaller.${m.id.split('-')[0]}`
        writeFileSync(join('src/app/main/cli', `${mod}.ts`), mutate(base, m))
        const specFile = `tests/unit/app/${mod}.windows.spec.ts`
        expect(spec.split(IMPORT).length).toBeGreaterThan(1)
        writeFileSync(specFile, spec.split(IMPORT).join(`'../../../src/app/main/cli/${mod}'`))
        const out = join(tmpdir(), `${mod}.json`)
        const r = spawnSync(
          'pnpm',
          ['exec', 'vitest', 'run', specFile, '--pool=forks', '--maxWorkers=1', '--reporter=json', `--outputFile=${out}`],
          { encoding: 'utf8', shell: true, timeout: 240_000, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST'))) },
        )
        let failed: string[] = []
        let passed = 0
        try {
          const json = JSON.parse(readFileSync(out, 'utf8'))
          for (const f of json.testResults) {
            for (const a of f.assertionResults) {
              if (a.status === 'failed') failed.push(a.fullName)
              else if (a.status === 'passed') passed += 1
            }
          }
        } catch (e) {
          failed = [`<<no json: ${String(e)} ${r.stderr.slice(0, 500)}>>`]
        }
        console.log(`MUTATION ${m.id} (${m.why}): ${failed.length} failed, ${passed} passed`)
        for (const name of failed) console.log(`  RED ${m.id}: ${name}`)
        try { const j2 = JSON.parse(readFileSync(out, 'utf8')); const f1 = j2.testResults.flatMap((f: any) => f.assertionResults).find((a: any) => a.status === 'failed'); if (f1) console.log(`  FIRSTFAIL ${m.id}: ${String(f1.failureMessages?.[0]).slice(0, 700)}`) } catch {}
        rmSync(specFile, { force: true })
        rmSync(join('src/app/main/cli', `${mod}.ts`), { force: true })
      },
      300_000,
    )
  }
})

// ---------- P3: long and oddly spaced PATH values through the production function ----------

const { updateWindowsUserPath } = await import('../../../src/app/main/cli/cliPathInstaller')

const P3_NAME = `OPENCOVE_REVIEW_P3_${process.pid}`
const PS = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

function ps(script: string, env: Record<string, string>): string {
  const r = spawnSync(
    PS,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { encoding: 'utf8', env: { ...process.env, ...env } },
  )
  expect(r.status, r.stderr).toBe(0)
  return r.stdout
}
const SEED = String.raw`$k=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment'); $k.DeleteValue($env:T_NAME,$false); if ($env:T_KIND -ne 'none') { $k.SetValue($env:T_NAME,$env:T_VALUE,[Microsoft.Win32.RegistryValueKind]$env:T_KIND) }`
const READ = String.raw`$k=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment'); $v=$k.GetValue($env:T_NAME,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); if ($null -eq $v) {'none';''} else {$k.GetValueKind($env:T_NAME).ToString(); [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($v))}`
function seedP3(kind: string, value: string): void {
  ps(SEED, { T_NAME: P3_NAME, T_KIND: kind, T_VALUE: value })
}
function readP3(): { kind: string; value: string | null } {
  const [kind, enc] = ps(READ, { T_NAME: P3_NAME }).trim().split(/\r?\n/)
  return { kind, value: kind === 'none' ? null : Buffer.from(enc ?? '', 'base64').toString() }
}

describe.runIf(isWindows)('P3 PATH shapes', () => {
  const target = String.raw`C:\Users\x\AppData\Local\OpenCove\bin`
  it('P3a: a 3100-character PATH keeps every entry and its type, add and remove round trip', async () => {
    const entries = Array.from({ length: 90 }, (_, i) => `C:\\Program Files\\Vendor${String(i).padStart(2, '0')}\\bin;`).join('')
    const original = `${entries}%SystemRoot%\\system32`
    expect(original.length).toBeGreaterThan(2047)
    seedP3('ExpandString', original)
    await updateWindowsUserPath(target, 'add', P3_NAME)
    const added = readP3()
    console.log(`PROBE P3a added: kind=${added.kind} length=${added.value?.length}`)
    expect(added).toEqual({ kind: 'ExpandString', value: `${original};${target}` })
    await updateWindowsUserPath(target, 'remove', P3_NAME)
    expect(readP3()).toEqual({ kind: 'ExpandString', value: original })
  })
  it('P3b: entries with surrounding spaces, empty segments and a trailing semicolon', async () => {
    const original = String.raw` C:\a b ; D:\c ;;E:\d;`
    seedP3('ExpandString', original)
    await updateWindowsUserPath(target, 'add', P3_NAME)
    const added = readP3()
    console.log(`PROBE P3b added: ${JSON.stringify(added)}`)
    await updateWindowsUserPath(target, 'remove', P3_NAME)
    const removed = readP3()
    console.log(`PROBE P3b removed: ${JSON.stringify(removed)} (seed ${JSON.stringify(original)})`)
    // A target written with surrounding spaces is the same entry.
    seedP3('ExpandString', String.raw`C:\a;  ${target}  `)
    await updateWindowsUserPath(target, 'add', P3_NAME)
    console.log(`PROBE P3b spaced-target add: ${JSON.stringify(readP3())}`)
    await updateWindowsUserPath(target, 'remove', P3_NAME)
    console.log(`PROBE P3b spaced-target remove: ${JSON.stringify(readP3())}`)
    seedP3('none', '')
  })
  it('P3c: another user entry that expands to the same folder is removed on uninstall', async () => {
    seedP3('ExpandString', String.raw`C:\a;%LOCALAPPDATA%\OpenCove\bin;D:\z`)
    const t = `${process.env.LOCALAPPDATA}\\OpenCove\\bin`
    await updateWindowsUserPath(t, 'remove', P3_NAME)
    console.log(`PROBE P3c: ${JSON.stringify(readP3())}`)
    seedP3('none', '')
  })
})
