import { withCliLauncherLock } from './cliLauncherLock'
import { randomUUID } from 'node:crypto'
import { app } from 'electron'
import { execFile } from 'node:child_process'
import { constants as fsConstants } from 'node:fs'
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { CliPathStatusResult } from '../../../shared/contracts/dto'
import { createAppError } from '../../../shared/errors/appError'
import { resolvePackagedCliScriptPath } from '../../../shared/runtime/opencoveRuntimePaths'

const CLI_WRAPPER_MARKER = '__OPENCOVE_CLI_WRAPPER__'
const CLI_WRAPPER_NAME = 'opencove'
const CLI_WRAPPER_OWNER_KEY = 'OPENCOVE_INSTALL_OWNER'
const CLI_WRAPPER_OWNER_DESKTOP = 'desktop'
const CLI_WRAPPER_KIND_KEY = 'OPENCOVE_WRAPPER_KIND'
const CLI_WRAPPER_ELECTRON_BIN_KEY = 'OPENCOVE_ELECTRON_BIN'
const CLI_WRAPPER_CLI_SCRIPT_KEY = 'OPENCOVE_CLI_SCRIPT'
const CLI_WRAPPER_PATHS_FILE_KEY = 'OPENCOVE_PATHS_FILE'
const CLI_WRAPPER_PATHS_SUFFIX = '.paths'

const execFileAsync = promisify(execFile)

function quoteSh(value: string): string {
  // Wrap the value in a single-quoted shell string.
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

function quoteCmdSetValue(value: string): string {
  return value.replace(/%/g, '%%')
}

function resolveWindowsLocalAppDataDir(): string {
  const normalized = process.env.LOCALAPPDATA?.trim()
  if (normalized) {
    return normalized
  }

  return join(app.getPath('home'), 'AppData', 'Local')
}

function resolveUserBinDir(platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    return join(resolveWindowsLocalAppDataDir(), 'OpenCove', 'bin')
  }

  return join(app.getPath('home'), '.local', 'bin')
}

function resolveCliWrapperName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? `${CLI_WRAPPER_NAME}.cmd` : CLI_WRAPPER_NAME
}

async function canWriteDirectory(dirPath: string): Promise<boolean> {
  try {
    await access(dirPath, fsConstants.W_OK)
    return true
  } catch {
    return false
  }
}

function resolveSystemBinDirs(platform: NodeJS.Platform): string[] {
  if (platform === 'darwin') {
    return ['/opt/homebrew/bin', '/usr/local/bin']
  }

  if (platform === 'linux') {
    return ['/usr/local/bin']
  }

  return []
}

function resolveCliScriptPath(): string {
  if (app.isPackaged) {
    return resolvePackagedCliScriptPath(process.resourcesPath)
  }

  return resolve(app.getAppPath(), 'out', 'cli', 'opencove.mjs')
}

function buildWrapperScript(executablePath: string, cliScriptPath: string): string {
  return `#!/bin/sh
# ${CLI_WRAPPER_MARKER}
# OPENCOVE_INSTALL_OWNER=${CLI_WRAPPER_OWNER_DESKTOP}
# OPENCOVE_WRAPPER_KIND=runtime
# OPENCOVE_ELECTRON_BIN=${executablePath}
# OPENCOVE_CLI_SCRIPT=${cliScriptPath}

ELECTRON_BIN=${quoteSh(executablePath)}
CLI_SCRIPT=${quoteSh(cliScriptPath)}

if [ ! -x "$ELECTRON_BIN" ]; then
  echo "[opencove] OpenCove executable not found: $ELECTRON_BIN" >&2
  exit 1
fi

case "$CLI_SCRIPT" in
  *.asar/*) ;;
  *)
    if [ ! -f "$CLI_SCRIPT" ]; then
      echo "[opencove] CLI entry not found: $CLI_SCRIPT" >&2
      exit 1
    fi
    ;;
esac

ELECTRON_RUN_AS_NODE=1 "$ELECTRON_BIN" "$CLI_SCRIPT" "$@"
`
}

/**
 * The extensionless launcher Git Bash and other MSYS shells run by name (a shell does not run a
 * `.cmd` file bare), as npm's cmd-shim writes beside `name.cmd`. Its paths are Windows paths in a
 * UTF-8 script, so no sidecar or variable is needed, and Git Bash tests and runs them as they are
 * (measured on windows-2022; cmd-shim's `cygpath` is for a path it builds from its own folder).
 * The program is exec'd, as cmd-shim does, so signals and the exit code reach it directly.
 * Messages use printf, as a backslash path must not meet an `echo` that expands escapes.
 *
 * WSL appends the Windows PATH, so a WSL shell can see and execute this file. There it is not a
 * launcher: it prints where the Windows install is and exits 127, as a missing command does.
 */
export function buildWindowsShellShim(executablePath: string, cliScriptPath: string): string {
  return `#!/bin/sh
# ${CLI_WRAPPER_MARKER}
# ${CLI_WRAPPER_OWNER_KEY}=${CLI_WRAPPER_OWNER_DESKTOP}
# ${CLI_WRAPPER_KIND_KEY}=runtime
# ${CLI_WRAPPER_ELECTRON_BIN_KEY}=${executablePath}
# ${CLI_WRAPPER_CLI_SCRIPT_KEY}=${cliScriptPath}

ELECTRON_BIN=${quoteSh(executablePath)}
CLI_SCRIPT=${quoteSh(cliScriptPath)}

case "$(uname -s 2>/dev/null)" in
  MINGW*|MSYS*|CYGWIN*) ;;
  *)
    printf '%s\\n' "[opencove] This is the Windows launcher; it runs from Git Bash, cmd and PowerShell, not here." >&2
    printf '%s\\n' "[opencove] OpenCove for Windows is installed at: $ELECTRON_BIN" >&2
    exit 127
    ;;
esac

if [ ! -x "$ELECTRON_BIN" ]; then
  printf '%s\\n' "[opencove] OpenCove executable not found: $ELECTRON_BIN" >&2
  exit 1
fi

case "$CLI_SCRIPT" in
  *.asar/*|*.asar\\\\*) ;;
  *)
    if [ ! -f "$CLI_SCRIPT" ]; then
      printf '%s\\n' "[opencove] CLI entry not found: $CLI_SCRIPT" >&2
      exit 1
    fi
    ;;
esac

ELECTRON_RUN_AS_NODE=1 exec "$ELECTRON_BIN" "$CLI_SCRIPT" "$@"
`
}

const NON_ASCII = /[^ -~]/
// The per-user folders cmd expands from the process environment, whatever the code page.
const PROFILE_VARIABLES = ['LOCALAPPDATA', 'USERPROFILE'] as const

/**
 * A cmd `set` value: the longest leading folder that is %LOCALAPPDATA% or %USERPROFILE% (compared
 * case-insensitively) is written as the variable, so a non-ASCII profile name stays out of the
 * launcher; the rest has its percent signs doubled.
 */
function toCmdValue(value: string, env: NodeJS.ProcessEnv): string {
  const lower = value.toLowerCase()
  let best: { name: string; length: number } | null = null
  for (const name of PROFILE_VARIABLES) {
    const base = env[name]?.replace(/[\\/]+$/, '')
    if (!base) {
      continue
    }
    const length = base.length
    if (
      lower.startsWith(base.toLowerCase()) &&
      (value.length === length || /[\\/]/.test(value[length])) &&
      (!best || length > best.length)
    ) {
      best = { name, length }
    }
  }
  return best
    ? `%${best.name}%${quoteCmdSetValue(value.slice(best.length))}`
    : quoteCmdSetValue(value)
}

/** Reads a launcher's metadata value back: `%%` is a percent sign, the two profile names expand. */
function expandCmdValue(value: string): string {
  return value.replace(/%%|%(LOCALAPPDATA|USERPROFILE)%/gi, (match, name?: string) =>
    name ? (process.env[name.toUpperCase()] ?? match) : '%',
  )
}

/** The raw, UTF-8 sidecar a launcher whose paths are non-ASCII even so loads them from. */
export function buildWindowsPathsFile(
  executablePath: string,
  cliScriptPath: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  return NON_ASCII.test(toCmdValue(executablePath, env) + toCmdValue(cliScriptPath, env))
    ? `${executablePath}|${cliScriptPath}\n`
    : null
}

/** Exported for the Windows spec. Written before the launcher, removed when it is not needed. */
export async function publishWindowsPathsFile(
  launcherPath: string,
  executablePath: string,
  cliScriptPath: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const contents = buildWindowsPathsFile(executablePath, cliScriptPath, env)
  const file = `${launcherPath}${CLI_WRAPPER_PATHS_SUFFIX}`
  if (contents === null) {
    await rm(file, { force: true })
  } else {
    await writeFile(file, contents, 'utf8')
  }
}

export function buildWindowsWrapperScript(
  executablePath: string,
  cliScriptPath: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const escapedExecutablePath = toCmdValue(executablePath, env)
  const escapedCliScriptPath = toCmdValue(cliScriptPath, env)
  // cmd misreads a batch file that holds any byte above 0x7F: from the first lines on, the
  // statements are cut at the wrong offsets (measured on windows-2022, with and without chcp
  // 65001, wherever the byte sits). So a launcher with a non-ASCII path stays pure ASCII and
  // loads both paths from a UTF-8 sidecar with `for /f`, the console code page switched to
  // UTF-8 for that and restored before anything else runs. That needs a console: a launcher
  // started with none (a detached process) cannot read a sidecar path, so a path under
  // %LOCALAPPDATA% or %USERPROFILE% is named through the variable and needs no sidecar at all.
  const sidecar = buildWindowsPathsFile(executablePath, cliScriptPath, env) !== null
  const restoreCodePage = sidecar ? 'chcp %OPENCOVE_CODE_PAGE% >nul\n' : ''
  const metadata = sidecar
    ? `rem ${CLI_WRAPPER_PATHS_FILE_KEY}=${CLI_WRAPPER_NAME}.cmd${CLI_WRAPPER_PATHS_SUFFIX}`
    : `rem ${CLI_WRAPPER_ELECTRON_BIN_KEY}=${escapedExecutablePath}
rem ${CLI_WRAPPER_CLI_SCRIPT_KEY}=${escapedCliScriptPath}`
  const loadPaths = sidecar
    ? `for /f "tokens=*" %%c in ('chcp') do for %%d in (%%c) do set "OPENCOVE_CODE_PAGE=%%d"
set "OPENCOVE_CODE_PAGE=%OPENCOVE_CODE_PAGE:.=%"
chcp 65001 >nul
for /f "usebackq tokens=1,2 delims=|" %%a in ("%~f0${CLI_WRAPPER_PATHS_SUFFIX}") do (set "ELECTRON_BIN=%%a" & set "CLI_SCRIPT=%%b")
`
    : `set "ELECTRON_BIN=${escapedExecutablePath}"
set "CLI_SCRIPT=${escapedCliScriptPath}"
`

  // Plain statements only. Delayed expansion stays off while a path is set or compared, so `!` is
  // literal, and it is switched on only to print one, so `&`, `)` and `^` cannot split the line.
  // A path is read through %VAR% only inside quotes, which cmd never re-parses.
  return `@echo off
setlocal DisableDelayedExpansion
rem ${CLI_WRAPPER_MARKER}
rem ${CLI_WRAPPER_OWNER_KEY}=${CLI_WRAPPER_OWNER_DESKTOP}
rem ${CLI_WRAPPER_KIND_KEY}=runtime
${metadata}

${loadPaths}
if not exist "%ELECTRON_BIN%" goto :opencove_no_electron

rem A script inside app.asar is read by Electron, not by the file system: skip the existence check.
if not "%CLI_SCRIPT:.asar\\=%"=="%CLI_SCRIPT%" goto :opencove_run
if not "%CLI_SCRIPT:.asar/=%"=="%CLI_SCRIPT%" goto :opencove_run
if not exist "%CLI_SCRIPT%" goto :opencove_no_script

:opencove_run
${restoreCodePage}set "ELECTRON_RUN_AS_NODE=1"
"%ELECTRON_BIN%" "%CLI_SCRIPT%" %*
exit /b %ERRORLEVEL%

:opencove_no_electron
setlocal EnableDelayedExpansion
echo [opencove] OpenCove executable not found: !ELECTRON_BIN! 1>&2
${restoreCodePage}exit /b 1

:opencove_no_script
setlocal EnableDelayedExpansion
echo [opencove] CLI entry not found: !CLI_SCRIPT! 1>&2
${restoreCodePage}exit /b 1
`
}

async function readWrapperIfOwned(targetPath: string): Promise<string | null> {
  try {
    const raw = await readFile(targetPath, 'utf8')
    return raw.includes(CLI_WRAPPER_MARKER) ? raw : null
  } catch {
    return null
  }
}

function readMetadataValue(wrapper: string, key: string): string | null {
  const prefix = `${key}=`
  const line = wrapper
    .split(/\r\n|\r|\n/)
    .map(candidate => candidate.trim().replace(/^(?:#|@?rem|::)\s*/i, ''))
    .find(candidate => candidate.startsWith(prefix))
    ?.slice(prefix.length)
    .trim()

  return line && line.length > 0 ? line : null
}

function readMetadataPath(wrapper: string, key: string): string | null {
  const value = readMetadataValue(wrapper, key)
  // Only a cmd launcher escapes its values; the Git Bash shim (`#!`) holds them raw.
  return process.platform === 'win32' && !wrapper.startsWith('#!')
    ? value
      ? expandCmdValue(value)
      : null
    : value
}

function normalizeWrapperPath(value: string): string {
  const normalized = value.replace(/[\\/]+$/g, '')
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function isDesktopManagedWrapper(wrapper: string): boolean {
  const owner = readMetadataValue(wrapper, CLI_WRAPPER_OWNER_KEY)
  if (owner === CLI_WRAPPER_OWNER_DESKTOP) {
    return true
  }

  if (owner) {
    return false
  }

  const electronBin = readMetadataPath(wrapper, CLI_WRAPPER_ELECTRON_BIN_KEY)
  const cliScript = readMetadataPath(wrapper, CLI_WRAPPER_CLI_SCRIPT_KEY)

  // Older Desktop wrappers did not carry an owner marker. Treat them as
  // Desktop-managed only when they point back at this app runtime.
  return (
    (electronBin
      ? normalizeWrapperPath(electronBin) === normalizeWrapperPath(process.execPath)
      : false) ||
    (cliScript
      ? normalizeWrapperPath(cliScript) === normalizeWrapperPath(resolveCliScriptPath())
      : false)
  )
}

/** Where a launcher points: its own metadata, or the sidecar a non-ASCII launcher loads. */
async function readWrapperTargets(
  targetPath: string,
  wrapper: string,
): Promise<{ electronBin: string; cliScript: string } | null> {
  if (readMetadataValue(wrapper, CLI_WRAPPER_PATHS_FILE_KEY)) {
    try {
      const [electronBin, cliScript] = (
        await readFile(`${targetPath}${CLI_WRAPPER_PATHS_SUFFIX}`, 'utf8')
      )
        .trim()
        .split('|')
      return electronBin && cliScript ? { electronBin, cliScript } : null
    } catch {
      return null
    }
  }

  const electronBin = readMetadataPath(wrapper, CLI_WRAPPER_ELECTRON_BIN_KEY)
  const cliScript = readMetadataPath(wrapper, CLI_WRAPPER_CLI_SCRIPT_KEY)
  return electronBin && cliScript ? { electronBin, cliScript } : null
}

async function canRunLauncher(electronBin: string, cliScript: string): Promise<boolean> {
  try {
    await access(electronBin, fsConstants.X_OK)
    await access(cliScript, fsConstants.F_OK)
    return true
  } catch {
    return false
  }
}

async function isWrapperHealthy(targetPath: string, wrapper: string): Promise<boolean> {
  const targets = await readWrapperTargets(targetPath, wrapper)
  return (
    readMetadataValue(wrapper, CLI_WRAPPER_KIND_KEY) === 'runtime' &&
    targets !== null &&
    (await canRunLauncher(targets.electronBin, targets.cliScript))
  )
}

/** Launchers installed beside the one at `targetPath`: on Windows, the Git Bash shim. */
function resolveCompanionLaunchers(targetPath: string, platform: NodeJS.Platform): string[] {
  return platform === 'win32' ? [join(dirname(targetPath), CLI_WRAPPER_NAME)] : []
}

/** A companion is ours to write or remove when it is absent or one of our own launchers. */
async function readOwnedCompanion(companion: string): Promise<string | null> {
  const wrapper = await readWrapperIfOwned(companion)
  return wrapper && isDesktopManagedWrapper(wrapper) ? wrapper : null
}

async function isCompanionHealthy(companion: string): Promise<boolean> {
  const wrapper = await readOwnedCompanion(companion)
  // Absent (an install from before the shim) or foreign: not ours to report; the cmd launcher
  // still works, and Install CLI writes the shim.
  return wrapper === null || (await isWrapperHealthy(companion, wrapper))
}

/** Everything Install CLI writes on Windows, under the caller's launcher lock. */
export async function publishWindowsLaunchers(
  launcherPath: string,
  executablePath: string,
  cliScriptPath: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const [shimPath] = resolveCompanionLaunchers(launcherPath, 'win32')
  // A foreign file called `opencove` stays: Git Bash then does not find ours, cmd is unaffected.
  const writeShim =
    (await readOwnedCompanion(shimPath)) !== null ||
    (await access(shimPath, fsConstants.F_OK).then(
      () => false,
      () => true,
    ))
  await publishWindowsPathsFile(launcherPath, executablePath, cliScriptPath, env)
  if (writeShim) {
    await writeFile(shimPath, buildWindowsShellShim(executablePath, cliScriptPath), 'utf8')
  }
  await writeFile(launcherPath, buildWindowsWrapperScript(executablePath, cliScriptPath, env), {
    encoding: 'utf8',
    mode: 0o755,
  })
}

function resolveInstallCandidates(platform: NodeJS.Platform): string[] {
  const candidates: string[] = []
  const wrapperName = resolveCliWrapperName(platform)
  for (const dirPath of resolveSystemBinDirs(platform)) {
    candidates.push(join(dirPath, wrapperName))
  }
  const userBin = resolveUserBinDir(platform)
  candidates.push(join(userBin, wrapperName))

  return candidates
}

function splitPathSegments(pathValue: string): string[] {
  return pathValue
    .split(';')
    .map(segment => segment.trim())
    .filter(segment => segment.length > 0)
}

function normalizeWindowsPathSegment(value: string): string {
  return value.replace(/[\\/]+$/g, '').toLowerCase()
}

function pathSegmentsContain(segments: string[], targetPath: string): boolean {
  const normalizedTarget = normalizeWindowsPathSegment(targetPath)
  return segments.some(segment => normalizeWindowsPathSegment(segment) === normalizedTarget)
}

function resolveWindowsPowerShellCommand(): string {
  const systemRoot = process.env.SystemRoot?.trim()
  if (systemRoot) {
    return join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  }

  return 'powershell.exe'
}

// The target, action and variable travel in the environment and the script in -EncodedCommand, so
// no quoting layer (execFile, PowerShell -Command argument joining, cmd) can change them. Windows
// PowerShell 5.1 does not pass arguments after `-Command <string>` into $args.
//
// The value is read and written through the registry API with DoNotExpandEnvironmentNames, as
// rustup and Scoop do: [Environment]::Get/SetEnvironmentVariable expands %VAR% entries and writes
// the result back as REG_SZ. The existing value type is kept (REG_EXPAND_SZ for a new value), and
// the dummy SetEnvironmentVariable below only exists to broadcast WM_SETTINGCHANGE. A failure is
// written as plain text and exit code 1: left to PowerShell, -EncodedCommand serialises stderr
// as CLIXML.
const WINDOWS_USER_PATH_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
try {
$name = $env:OPENCOVE_PATH_VARIABLE
$target = $env:OPENCOVE_PATH_TARGET
$action = $env:OPENCOVE_PATH_ACTION
if (-not $name -or -not $target -or ($action -ne 'add' -and $action -ne 'remove')) {
  throw 'OpenCove PATH update: missing or invalid input'
}
function Get-Key([string]$entry) {
  $plain = $entry.Trim().Trim('"').Replace('/', '\')
  [Environment]::ExpandEnvironmentVariables($plain).Trim().TrimEnd('\').ToLowerInvariant()
}
$options = [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
try {
  $raw = $key.GetValue($name, $null, $options)
  $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
  if ($null -eq $raw) {
    $raw = ''
  } else {
    $kind = $key.GetValueKind($name)
    if ($kind -ne 'String' -and $kind -ne 'ExpandString') { throw "Unsupported registry value type: $kind" }
  }
  $segments = @($raw -split ';' | Where-Object { $_.Trim().Length -gt 0 })
  $wanted = Get-Key $target
  $kept = @($segments | Where-Object { (Get-Key $_) -ne $wanted })
  if ($action -eq 'add') {
    if ($kept.Count -ne $segments.Count) { return }
    $next = $segments + $target
  } else {
    if ($kept.Count -eq $segments.Count) { return }
    $next = $kept
  }
  if ($next.Count -eq 0) {
    $key.DeleteValue($name, $false)
  } else {
    $key.SetValue($name, ($next -join ';'), $kind)
  }
} finally {
  $key.Close()
}
[Environment]::SetEnvironmentVariable('OPENCOVE_BROADCAST_ONLY', $null, 'User')
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
`

function describeExecFailure(error: unknown): string {
  const failure = error as { code?: unknown; stderr?: unknown; message?: unknown }
  const stderr = typeof failure.stderr === 'string' ? failure.stderr.trim() : ''
  const code =
    typeof failure.code === 'number' || typeof failure.code === 'string' ? failure.code : 'unknown'
  const detail = stderr || (error instanceof Error ? error.message.split(/\r?\n/)[0] : '')
  return `PowerShell user PATH update failed (exit code ${code}): ${detail}`.slice(0, 2000)
}

/** Exported for the Windows spec, which uses a scratch variable; production callers use `Path`. */
export async function updateWindowsUserPath(
  targetPath: string,
  action: 'add' | 'remove',
  variableName = 'Path',
): Promise<void> {
  try {
    await execFileAsync(
      resolveWindowsPowerShellCommand(),
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        Buffer.from(WINDOWS_USER_PATH_SCRIPT, 'utf16le').toString('base64'),
      ],
      {
        env: {
          ...process.env,
          OPENCOVE_PATH_VARIABLE: variableName,
          OPENCOVE_PATH_TARGET: targetPath,
          OPENCOVE_PATH_ACTION: action,
        },
        windowsHide: true,
      },
    )
  } catch (error) {
    const debugMessage = describeExecFailure(error)
    // oxlint-disable-next-line no-console -- the UI shows a generic error; the log keeps the cause.
    console.error(`[opencove] ${debugMessage}`)
    throw createAppError('common.unexpected', { debugMessage })
  }
}

async function ensureWindowsUserPathIncludes(dirPath: string): Promise<void> {
  const currentSegments = splitPathSegments(process.env.PATH ?? '')
  if (!pathSegmentsContain(currentSegments, dirPath)) {
    process.env.PATH = [...currentSegments, dirPath].join(';')
  }

  await updateWindowsUserPath(dirPath, 'add')
}

async function removeWindowsUserPathEntry(dirPath: string): Promise<void> {
  const currentSegments = splitPathSegments(process.env.PATH ?? '').filter(
    segment => normalizeWindowsPathSegment(segment) !== normalizeWindowsPathSegment(dirPath),
  )
  process.env.PATH = currentSegments.join(';')

  await updateWindowsUserPath(dirPath, 'remove')
}

// @compat legacy-cli-launchers
/** Best-effort startup migration. Ownership and the exact old target must both match. */
export async function repairLegacyCliLaunchers(): Promise<void> {
  const cliScriptPath = resolveCliScriptPath()
  const legacyPath = resolve(dirname(cliScriptPath), '../../src/app/cli/opencove.mjs')

  /** Rewrites one launcher that still points at the legacy entry; called under the group's lock. */
  const repairLauncher = async (filePath: string, isShim: boolean): Promise<void> => {
    const wrapper = await readWrapperIfOwned(filePath)
    if (!wrapper || !isDesktopManagedWrapper(wrapper)) {
      return
    }
    const script = readMetadataPath(wrapper, CLI_WRAPPER_CLI_SCRIPT_KEY)
    const executable = readMetadataPath(wrapper, CLI_WRAPPER_ELECTRON_BIN_KEY)
    if (
      !script ||
      !executable ||
      normalizeWrapperPath(script) !== normalizeWrapperPath(legacyPath) ||
      normalizeWrapperPath(executable) !== normalizeWrapperPath(process.execPath)
    ) {
      return
    }
    const replacement = isShim
      ? buildWindowsShellShim(process.execPath, cliScriptPath)
      : process.platform === 'win32'
        ? buildWindowsWrapperScript(process.execPath, cliScriptPath)
        : buildWrapperScript(process.execPath, cliScriptPath)
    if (!(await canRunLauncher(process.execPath, cliScriptPath))) {
      return
    }
    const temporary = `${filePath}.${randomUUID()}.tmp`
    let publishedPaths = false
    try {
      await writeFile(temporary, replacement, { encoding: 'utf8', mode: 0o755, flag: 'wx' })
      // Defense against older publishers that do not participate in the lock protocol.
      if ((await readWrapperIfOwned(filePath)) !== wrapper) {
        return
      }
      if (process.platform === 'win32' && !isShim) {
        await publishWindowsPathsFile(filePath, process.execPath, cliScriptPath)
        publishedPaths = true
      }
      await rename(temporary, filePath)
    } catch {
      // Permission failures retain the old launcher and its packaged compatibility shim.
      // A legacy launcher uses no sidecar, so the one just written is an orphan.
      if (publishedPaths) {
        await rm(`${filePath}${CLI_WRAPPER_PATHS_SUFFIX}`, { force: true }).catch(() => {})
      }
    } finally {
      await rm(temporary, { force: true }).catch(() => {})
    }
  }

  await Promise.all(
    resolveInstallCandidates(process.platform).map(async targetPath => {
      const companions = resolveCompanionLaunchers(targetPath, process.platform)
      // Most candidates hold no Desktop launcher; never create lock files in their directories.
      const owned = await Promise.all(
        [targetPath, ...companions].map(async file => {
          const existing = await readWrapperIfOwned(file)
          return existing !== null && isDesktopManagedWrapper(existing)
        }),
      )
      if (!owned.some(Boolean)) {
        return
      }
      // One lock per install, the cmd launcher's, covers every file it publishes.
      await withCliLauncherLock(targetPath, async () => {
        await repairLauncher(targetPath, false)
        for (const companion of companions) {
          await repairLauncher(companion, true)
        }
      }).catch(() => {}) // Busy or inaccessible: retain the compatibility shim.
    }),
  )
}

export async function resolveCliPathStatus(): Promise<CliPathStatusResult> {
  const candidates = resolveInstallCandidates(process.platform)
  const ownedCandidates = await Promise.all(
    candidates.map(async candidate => {
      const wrapper = await readWrapperIfOwned(candidate)
      const owned = wrapper !== null && isDesktopManagedWrapper(wrapper)
      const companions = resolveCompanionLaunchers(candidate, process.platform)
      const ownedCompanions = (
        await Promise.all(companions.map(async file => await readOwnedCompanion(file)))
      ).filter(companion => companion !== null)
      // An owned launcher whose partner is gone (an older OpenCove removed only the cmd file)
      // still counts as installed, so Install CLI can repair it and uninstall can remove it.
      if (!owned && ownedCompanions.length === 0) {
        return null
      }

      const healthy =
        owned &&
        (await isWrapperHealthy(candidate, wrapper)) &&
        (await Promise.all(companions.map(isCompanionHealthy))).every(Boolean)
      return { wrapper, healthy }
    }),
  )

  for (let index = 0; index < candidates.length; index += 1) {
    const ownedCandidate = ownedCandidates[index]
    if (ownedCandidate) {
      return {
        installed: true,
        path: candidates[index],
        healthy: ownedCandidate.healthy,
      }
    }
  }

  return { installed: false, path: null, healthy: false }
}

async function resolveWritableInstallTarget(): Promise<string> {
  const candidates = resolveInstallCandidates(process.platform)
  const userBinDir = resolveUserBinDir(process.platform)

  const [ownedCandidates, existsCandidates, writableDirCandidates] = await Promise.all([
    Promise.all(candidates.map(async candidate => await readWrapperIfOwned(candidate))),
    Promise.all(
      candidates.map(async candidate => {
        try {
          await access(candidate, fsConstants.F_OK)
          return true
        } catch {
          return false
        }
      }),
    ),
    Promise.all(
      candidates.map(async candidate => {
        const dirPath = dirname(candidate)
        if (dirPath === userBinDir) {
          return true
        }

        return await canWriteDirectory(dirPath)
      }),
    ),
  ])

  for (let index = 0; index < candidates.length; index += 1) {
    if (ownedCandidates[index]) {
      return candidates[index]
    }
  }

  let selectedIndex: number | null = null
  for (let index = 0; index < candidates.length; index += 1) {
    if (existsCandidates[index]) {
      continue
    }

    if (!writableDirCandidates[index]) {
      continue
    }

    selectedIndex = index
    break
  }

  if (selectedIndex !== null) {
    const targetPath = candidates[selectedIndex]
    if (dirname(targetPath) === userBinDir) {
      await mkdir(userBinDir, { recursive: true })
    }

    return targetPath
  }

  throw createAppError('common.unavailable', {
    debugMessage: 'No writable CLI install target found.',
  })
}

export async function installCliToPath(): Promise<CliPathStatusResult> {
  const targetPath = await resolveWritableInstallTarget()
  const cliScriptPath = resolveCliScriptPath()

  try {
    await access(cliScriptPath, fsConstants.F_OK)
  } catch {
    throw createAppError('common.unavailable', {
      debugMessage: `CLI entry is missing: ${cliScriptPath}`,
    })
  }

  await mkdir(dirname(targetPath), { recursive: true })
  await withCliLauncherLock(targetPath, async () => {
    if (process.platform === 'win32') {
      await publishWindowsLaunchers(targetPath, process.execPath, cliScriptPath)
    } else {
      await writeFile(targetPath, buildWrapperScript(process.execPath, cliScriptPath), {
        encoding: 'utf8',
        mode: 0o755,
      })
    }
  })
  if (process.platform === 'win32') {
    await ensureWindowsUserPathIncludes(dirname(targetPath))
  }

  return { installed: true, path: targetPath, healthy: true }
}

export async function uninstallCliFromPath(): Promise<CliPathStatusResult> {
  const status = await resolveCliPathStatus()
  if (!status.installed || !status.path) {
    return { installed: false, path: null, healthy: false }
  }

  const target = status.path
  const removed = await withCliLauncherLock(target, async () => {
    let removedAny = false
    const wrapper = await readWrapperIfOwned(target)
    if (wrapper && isDesktopManagedWrapper(wrapper)) {
      await rm(target, { force: true })
      await rm(`${target}${CLI_WRAPPER_PATHS_SUFFIX}`, { force: true })
      removedAny = true
    }
    for (const companion of resolveCompanionLaunchers(target, process.platform)) {
      if (await readOwnedCompanion(companion)) {
        await rm(companion, { force: true })
        removedAny = true
      }
    }
    return removedAny
  })
  if (!removed) {
    return await resolveCliPathStatus()
  }
  if (process.platform === 'win32') {
    await removeWindowsUserPathEntry(dirname(status.path))
  }
  return { installed: false, path: null, healthy: false }
}
