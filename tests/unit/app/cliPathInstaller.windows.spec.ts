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
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '', getAppPath: () => '', isPackaged: true },
}))

const { buildWindowsWrapperScript, publishWindowsPathsFile } =
  await import('../../../src/app/main/cli/cliPathInstaller')

const isWindows = process.platform === 'win32'
const SRC = 'src/app/main/cli/cliPathInstaller.ts'
const ORIG_SPEC = 'tests/unit/app/orig766.windows.txt'
const IMPORT = "'../../../src/app/main/cli/cliPathInstaller'"

type Mutation = { id: string; why: string; edits: Array<[string, string]> }

const MUTATIONS: Mutation[] = [
  { id: 'M0-none', why: 'control: unmutated copy must be green', edits: [] },
  {
    id: 'M1-expand-names',
    why: 'drop DoNotExpandEnvironmentNames',
    edits: [
      [
        '$options = [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames',
        '$options = [Microsoft.Win32.RegistryValueOptions]::None',
      ],
    ],
  },
  {
    id: 'M2-force-string',
    why: 'force REG_SZ',
    edits: [
      [
        '$kind = [Microsoft.Win32.RegistryValueKind]::ExpandString',
        '$kind = [Microsoft.Win32.RegistryValueKind]::String',
      ],
      ['$kind = $key.GetValueKind($name)', '$kind = [Microsoft.Win32.RegistryValueKind]::String'],
    ],
  },
  {
    id: 'M3-no-broadcast',
    why: 'remove the broadcast',
    edits: [
      [
        "[Environment]::SetEnvironmentVariable('OPENCOVE_BROADCAST_ONLY', $null, 'User')\n",
        '\n',
      ],
    ],
  },
  {
    id: 'M4-args',
    why: 'read $args again, pass them after -Command',
    edits: [
      ['$env:OPENCOVE_PATH_TARGET', '$args[0]'],
      ['$env:OPENCOVE_PATH_ACTION', '$args[1]'],
      [
        "'-EncodedCommand',\n        Buffer.from(WINDOWS_USER_PATH_SCRIPT, 'utf16le').toString('base64'),",
        "'-Command',\n        WINDOWS_USER_PATH_SCRIPT,\n        targetPath,\n        action,",
      ],
    ],
  },
  {
    id: 'M5-findstr',
    why: 'old findstr archive test',
    edits: [
      [
        'if not "%CLI_SCRIPT:.asar\\\\=%"=="%CLI_SCRIPT%" goto :opencove_run\nif not "%CLI_SCRIPT:.asar/=%"=="%CLI_SCRIPT%" goto :opencove_run\n',
        'echo "%CLI_SCRIPT%" | findstr /i /c:".asar\\\\" /c:".asar/" >nul\nif not errorlevel 1 goto :opencove_run\n',
      ],
    ],
  },
  {
    id: 'M6-no-setlocal',
    why: 'remove setlocal',
    edits: [['setlocal DisableDelayedExpansion\nrem ${CLI_WRAPPER_MARKER}', 'rem ${CLI_WRAPPER_MARKER}']],
  },
  {
    id: 'M7-no-restore',
    why: 'remove the code-page restore',
    edits: [["sidecar ? 'chcp %OPENCOVE_CODE_PAGE% >nul\\n' : ''", "''"]],
  },
  {
    id: 'M8-inline-nonascii',
    why: 'write the launcher with the non-ASCII path inline instead of the sidecar',
    edits: [['const NON_ASCII = /[^ -~]/', 'const NON_ASCII = /(?!)/']],
  },
  {
    id: 'M9-key-no-expand',
    why: 'duplicate check without ExpandEnvironmentVariables',
    edits: [['[Environment]::ExpandEnvironmentVariables($entry).Trim()', '$entry.Trim()']],
  },
  {
    id: 'M10-no-noop',
    why: 'add always appends (no-op return dropped)',
    edits: [['if ($kept.Count -ne $segments.Count) { return }', '']],
  },
  {
    id: 'M11-no-delete',
    why: 'write an empty value instead of deleting it',
    edits: [['$key.DeleteValue($name, $false)', "$key.SetValue($name, '', $kind)"]],
  },
  {
    id: 'M12-no-exit-code',
    why: 'launcher swallows the exit code',
    edits: [['exit /b %ERRORLEVEL%\n\n:opencove_no_electron', 'exit /b 0\n\n:opencove_no_electron']],
  },
  {
    id: 'M13-no-electron-check',
    why: 'launcher skips the executable check',
    edits: [['if not exist "%ELECTRON_BIN%" goto :opencove_no_electron\n', '']],
  },
  {
    id: 'M14-no-archive-skip-for-slash',
    why: 'forward-slash archive form dropped (spec only uses backslash paths)',
    edits: [['if not "%CLI_SCRIPT:.asar/=%"=="%CLI_SCRIPT%" goto :opencove_run\n', '']],
  },
  {
    id: 'M15-delayed-echo-off',
    why: 'error echo uses %VAR% again',
    edits: [
      ['setlocal EnableDelayedExpansion\necho [opencove] CLI entry not found: !CLI_SCRIPT! 1>&2', 'echo [opencove] CLI entry not found: %CLI_SCRIPT% 1>&2'],
    ],
  },
  {
    id: 'M16-sidecar-ignored-in-loader',
    why: 'sidecar launcher forgets usebackq (quoted path misread)',
    edits: [['for /f "usebackq tokens=1,2 delims=|"', 'for /f "tokens=1,2 delims=|"']],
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
        rmSync(specFile, { force: true })
        rmSync(join('src/app/main/cli', `${mod}.ts`), { force: true })
      },
      300_000,
    )
  }
})

// ---------- probes against the real production file ----------

describe.runIf(isWindows)('review probes', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'opencove-probe-'))
  const node = join(scratch, 'node.exe')
  try {
    linkSync(process.execPath, node)
  } catch {
    copyFileSync(process.execPath, node)
  }
  const preload = join(scratch, 'preload.cjs')
  writeFileSync(
    preload,
    `process.stdout.write(JSON.stringify({ argv: process.argv.slice(1) }))\nprocess.exit(Number(process.env.STANDIN_EXIT || 0))`,
  )

  function layout(name: string): { launcher: string; electron: string; root: string } {
    const root = join(scratch, name)
    mkdirSync(join(root, 'bin'), { recursive: true })
    mkdirSync(join(root, 'app'), { recursive: true })
    const electron = join(root, 'app', 'node.exe')
    copyFileSync(node, electron)
    return { launcher: join(root, 'bin', 'opencove.cmd'), electron, root }
  }

  function runCmd(launcher: string, args: string, cwd?: string) {
    return spawnSync('cmd.exe', ['/d', '/s', '/c', `"opencove ${args}"`], {
      encoding: 'utf8',
      windowsVerbatimArguments: true,
      cwd,
      env: {
        ...process.env,
        PATH: `${dirname(launcher)};${process.env.PATH}`,
        NODE_OPTIONS: `--require=${preload}`,
        STANDIN_EXIT: '7',
      },
      timeout: 60_000,
    })
  }

  // P1: LF-only batch files can mis-resolve goto labels that straddle a 512-byte boundary.
  // Sweep the script path length so every label crosses every offset, LF and CRLF.
  for (const eol of ['LF', 'CRLF'] as const) {
    it(`P1 label offset sweep (${eol})`, async () => {
      const bad: string[] = []
      const { launcher, electron, root } = layout(`sweep${eol}`)
      let runs = 0
      for (let pad = 0; pad <= 600; pad += 1) {
        const dir = 'p'.repeat(pad)
        const asarScript = join(root, 'app', 'resources', 'app.asar', dir, 'opencove.mjs')
        const plainScript = join(root, 'app', 'zz.bak', dir, 'opencove.mjs')
        for (const [kind, script, elec] of [
          ['run', asarScript, electron],
          ['noscript', plainScript, electron],
          ['noelectron', asarScript, join(root, 'app', 'missing.exe')],
        ] as const) {
          await publishWindowsPathsFile(launcher, elec, script)
          let text = buildWindowsWrapperScript(elec, script)
          if (eol === 'CRLF') text = text.replace(/\n/g, '\r\n')
          writeFileSync(launcher, text)
          const r = runCmd(launcher, 'ping')
          runs += 1
          const ok =
            kind === 'run'
              ? r.status === 7 && r.stdout.includes('"ping"')
              : r.status === 1 &&
                r.stderr.includes(kind === 'noscript' ? 'CLI entry not found' : 'executable not found')
          if (!ok) bad.push(`${kind}@pad${pad}(len ${text.length}) status=${r.status} err=${r.stderr.slice(0, 80).replace(/\r?\n/g, ' ')}`)
        }
      }
      console.log(`PROBE P1 ${eol}: ${runs} runs, ${bad.length} bad`)
      for (const b of bad.slice(0, 40)) console.log(`  BAD ${eol}: ${b}`)
    }, 600_000)
  }

  // P2: code-page restore, observed through a fake chcp.cmd found in the working directory first.
  // It prints a German line for a bare `chcp` and records every set call.
  it('P2 code page: parse of a localised chcp line and restore on every exit path', async () => {
    const fakeDir = join(scratch, 'fakechcp')
    mkdirSync(fakeDir, { recursive: true })
    const log = join(fakeDir, 'chcp.log')
    writeFileSync(
      join(fakeDir, 'chcp.cmd'),
      [
        '@echo off',
        'if "%~1"=="" (',
        '  echo Aktive Codepage: 850.',
        '  exit /b 0',
        ')',
        `echo set %*>> "${log}"`,
        'exit /b 0',
        '',
      ].join('\r\n'),
    )
    const results: string[] = []
    for (const kind of ['run', 'noscript', 'noelectron'] as const) {
      const { launcher, electron, root } = layout(`cp-${kind}`)
      const script =
        kind === 'noscript'
          ? join(root, 'app', 'José.bak', 'opencove.mjs')
          : join(root, 'app', 'José', 'app.asar', 'opencove.mjs')
      const elec = kind === 'noelectron' ? join(root, 'app', 'missing.exe') : electron
      await publishWindowsPathsFile(launcher, elec, script)
      writeFileSync(launcher, buildWindowsWrapperScript(elec, script))
      rmSync(log, { force: true })
      const r = runCmd(launcher, 'ping', fakeDir)
      let calls = ''
      try {
        calls = readFileSync(log, 'utf8').replace(/\r?\n/g, ' | ')
      } catch {
        calls = '<no chcp set calls>'
      }
      results.push(`${kind}: status=${r.status} chcp-calls=${calls} err=${r.stderr.slice(0, 100).replace(/\r?\n/g, ' ')}`)
    }
    for (const line of results) console.log(`PROBE P2 ${line}`)
    expect(true).toBe(true)
  }, 120_000)
})
