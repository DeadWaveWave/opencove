import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(mkdtempSync(join(tmpdir(), 'p766-')), 'Ünï cødé 日本')
mkdirSync(root, { recursive: true })
const exe = join(root, 'whoami.exe')
copyFileSync(join(process.env.SystemRoot, 'System32', 'whoami.exe'), exe)
const script = join(root, 'app.asar', 'cli.mjs')
const meta = `rem __OPENCOVE_CLI_WRAPPER__\nrem OPENCOVE_ELECTRON_BIN=${exe}\nrem OPENCOVE_CLI_SCRIPT=${script}\n`
const raw = `rem OPENCOVE_UTF8_PATHS=${exe}|${script}\n`
const getCp = `for /f "tokens=2 delims=:." %%c in ('chcp') do set "CP=%%c"\nchcp 65001 >nul\n`
const load = `for /f "usebackq tokens=1,* delims==" %%a in (\`findstr /b /c:"rem OPENCOVE_UTF8_PATHS=" "%~f0"\`) do for /f "tokens=1,2 delims=|" %%x in ("%%b") do (set "ELECTRON_BIN=%%x" & set "CLI_SCRIPT=%%y")\n`
const run = (restore) => `if not exist "%ELECTRON_BIN%" goto :nope
:opencove_run
${restore}"%ELECTRON_BIN%" /? >nul
echo RESULT exe-exit-%ERRORLEVEL%
exit /b 0
:nope
echo RESULT missing-exe [%ELECTRON_BIN%]
${restore}exit /b 1
`
const R = 'chcp %CP% >nul\n'
const variants = {
  U1_generated_shape: `@echo off\nsetlocal DisableDelayedExpansion\n${getCp}${load}\n${run(R)}${meta}${raw}`,
  U1t_trace: `@echo on\nsetlocal DisableDelayedExpansion\n${getCp}${load}\n${run(R)}${meta}${raw}`,
  U2_no_restore: `@echo off\nsetlocal DisableDelayedExpansion\n${getCp}${load}\n${run('')}${meta}${raw}`,
  U3_only_raw_line_nonascii: `@echo off\nsetlocal DisableDelayedExpansion\n${getCp}${load}\n${run(R)}${raw}`,
  U4_no_chcp_at_all: `@echo off\nsetlocal DisableDelayedExpansion\n${load}\n${run('')}${raw}`,
  U5_chcp_no_restore_no_label: `@echo off\n${getCp}${load}\n"%ELECTRON_BIN%" /? >nul\necho RESULT exe-exit-%ERRORLEVEL%\nexit /b 0\n${raw}`,
}
for (const [name, text] of Object.entries(variants)) {
  const file = join(root, `${name}.cmd`)
  writeFileSync(file, text, 'utf8')
  for (const [label, cmdline] of [['cp437', `""${file}""`], ['cp65001', `"chcp 65001 >nul & "${file}""`]]) {
    const r = spawnSync('cmd.exe', ['/d', '/s', '/c', cmdline], { encoding: 'utf8', windowsVerbatimArguments: true })
    console.log(`== ${name} [${label}] status=${r.status}`)
    console.log(JSON.stringify((r.stdout + '|ERR|' + r.stderr).split(/\r?\n/).filter(Boolean).slice(0, 14)))
  }
}
