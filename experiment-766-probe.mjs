import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(mkdtempSync(join(tmpdir(), 'p766-')), 'Ünï cødé 日本')
mkdirSync(root, { recursive: true })
const exe = join(root, 'whoami.exe')
copyFileSync(join(process.env.SystemRoot, 'System32', 'whoami.exe'), exe)
const script = join(root, 'app.asar', 'cli.mjs')
const meta = `rem OPENCOVE_ELECTRON_BIN=${exe}\nrem OPENCOVE_CLI_SCRIPT=${script}\n`
const run = `if not exist "%ELECTRON_BIN%" (echo RESULT missing-exe & exit /b 1)
if not "%CLI_SCRIPT:.asar\\=%"=="%CLI_SCRIPT%" (echo RESULT archive-ok) else (echo RESULT no-archive)
"%ELECTRON_BIN%" /? >nul
echo RESULT exe-exit-%ERRORLEVEL%
`
const prefixCp = `for /f "tokens=2 delims=:." %%c in ('chcp') do set "CP=%%c"\nchcp 65001 >nul\n`
const sets = `set "ELECTRON_BIN=${exe}"\nset "CLI_SCRIPT=${script}"\n`
const variants = {
  A_current_chcp_midfile_with_rem: `@echo off\nsetlocal DisableDelayedExpansion\n${prefixCp}rem __M__\n${meta}\n${sets}chcp %CP% >nul\n${run}`,
  B_plain_utf8_no_chcp: `@echo off\n${sets}${run}`,
  C_chcp_first_no_rem_no_labels: `@echo off\n${prefixCp}${sets}chcp %CP% >nul\n${run}`,
  D_chcp_first_rem_at_end: `@echo off\n${prefixCp}${sets}chcp %CP% >nul\n${run}exit /b %ERRORLEVEL%\n${meta}`,
  E_sidecar_ascii_batch: `@echo off\n${prefixCp}for /f "usebackq tokens=1,2 delims=|" %%a in ("%~dp0E.paths") do (set "ELECTRON_BIN=%%a" & set "CLI_SCRIPT=%%b")\nchcp %CP% >nul\n${run}`,
}
writeFileSync(join(root, 'E.paths'), `${exe}|${script}\n`, 'utf8')
for (const [name, text] of Object.entries(variants)) {
  const file = join(root, `${name}.cmd`)
  writeFileSync(file, text, 'utf8')
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', `"chcp 65001 >nul & "${file}""`], { encoding: 'utf8', windowsVerbatimArguments: true })
  const r2 = spawnSync('cmd.exe', ['/d', '/s', '/c', `""${file}""`], { encoding: 'utf8', windowsVerbatimArguments: true })
  console.log(`== ${name}`)
  console.log('  console cp65001:', JSON.stringify((r.stdout + r.stderr).split(/\r?\n/).filter(Boolean).slice(0, 8)))
  console.log('  console default:', JSON.stringify((r2.stdout + r2.stderr).split(/\r?\n/).filter(Boolean).slice(0, 8)))
}
const sh = spawnSync('cmd.exe', ['/d', '/s', '/c', `"for %I in ("${exe}") do @echo SHORT %~sI"`], { encoding: 'utf8', windowsVerbatimArguments: true })
console.log('short path:', sh.stdout)
