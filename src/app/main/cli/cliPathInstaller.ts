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

export function buildWindowsWrapperScript(executablePath: string, cliScriptPath: string): string {
  const escapedExecutablePath = quoteCmdSetValue(executablePath)
  const escapedCliScriptPath = quoteCmdSetValue(cliScriptPath)
  const metadata = `rem ${CLI_WRAPPER_MARKER}
rem OPENCOVE_INSTALL_OWNER=${CLI_WRAPPER_OWNER_DESKTOP}
rem OPENCOVE_WRAPPER_KIND=runtime
rem OPENCOVE_ELECTRON_BIN=${escapedExecutablePath}
rem OPENCOVE_CLI_SCRIPT=${escapedCliScriptPath}
`

  // cmd reads a batch file in the console code page, and any byte above 0x7F in it makes cmd
  // misread the lines that follow (measured on windows-2022, with and without chcp 65001). So a
  // launcher with a non-ASCII path keeps every statement ASCII: the metadata moves after the
  // last `exit`, which cmd never reads, and the paths are loaded with `for /f` from a raw
  // OPENCOVE_UTF8_PATHS line there (found by findstr, so no other line is parsed as data), with
  // the console code page switched to UTF-8 and back.
  const unicode = /[^ -~]/.test(executablePath + cliScriptPath)
  const restoreCodePage = unicode ? 'chcp %OPENCOVE_CODE_PAGE% >nul\n' : ''
  const loadPaths = unicode
    ? `for /f "tokens=2 delims=:." %%c in ('chcp') do set "OPENCOVE_CODE_PAGE=%%c"
chcp 65001 >nul
for /f "usebackq tokens=1,* delims==" %%a in (\`findstr /b /c:"rem OPENCOVE_UTF8_PATHS=" "%~f0"\`) do for /f "tokens=1,2 delims=|" %%x in ("%%b") do (set "ELECTRON_BIN=%%x" & set "CLI_SCRIPT=%%y")
`
    : `set "ELECTRON_BIN=${escapedExecutablePath}"
set "CLI_SCRIPT=${escapedCliScriptPath}"
`

  // Plain statements only. Delayed expansion stays off while a path is set or compared, so `!` is
  // literal, and it is switched on only to print one, so `&`, `)` and `^` cannot split the line.
  // A path is read through %VAR% only inside quotes, which cmd never re-parses.
  return `@echo off
setlocal DisableDelayedExpansion
${unicode ? '' : metadata}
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
${unicode ? `${metadata}rem OPENCOVE_UTF8_PATHS=${executablePath}|${cliScriptPath}\n` : ''}`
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
  return process.platform === 'win32' ? (value?.replaceAll('%%', '%') ?? null) : value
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

async function isWrapperHealthy(wrapper: string): Promise<boolean> {
  const kind = readMetadataValue(wrapper, CLI_WRAPPER_KIND_KEY)
  const electronBin = readMetadataPath(wrapper, CLI_WRAPPER_ELECTRON_BIN_KEY)
  const cliScript = readMetadataPath(wrapper, CLI_WRAPPER_CLI_SCRIPT_KEY)

  if (kind !== 'runtime' || !electronBin || !cliScript) {
    return false
  }

  try {
    await access(electronBin, fsConstants.X_OK)
    await access(cliScript, fsConstants.F_OK)
    return true
  } catch {
    return false
  }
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
// the dummy SetEnvironmentVariable below only exists to broadcast WM_SETTINGCHANGE.
const WINDOWS_USER_PATH_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$name = $env:OPENCOVE_PATH_VARIABLE
$target = $env:OPENCOVE_PATH_TARGET
$action = $env:OPENCOVE_PATH_ACTION
if (-not $name -or -not $target -or ($action -ne 'add' -and $action -ne 'remove')) {
  throw 'OpenCove PATH update: missing or invalid input'
}
function Get-Key([string]$entry) {
  [Environment]::ExpandEnvironmentVariables($entry).Trim().TrimEnd('\', '/').ToLowerInvariant()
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
  await Promise.all(
    resolveInstallCandidates(process.platform).map(async targetPath => {
      // Most candidates hold no Desktop launcher; never create lock files in their directories.
      const existing = await readWrapperIfOwned(targetPath)
      if (!existing || !isDesktopManagedWrapper(existing)) {
        return
      }
      await withCliLauncherLock(targetPath, async () => {
        const wrapper = await readWrapperIfOwned(targetPath)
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
        const replacement =
          process.platform === 'win32'
            ? buildWindowsWrapperScript(process.execPath, cliScriptPath)
            : buildWrapperScript(process.execPath, cliScriptPath)
        if (!(await isWrapperHealthy(replacement))) {
          return
        }
        const temporary = `${targetPath}.${randomUUID()}.tmp`
        try {
          await writeFile(temporary, replacement, { encoding: 'utf8', mode: 0o755, flag: 'wx' })
          // Defense against older publishers that do not participate in the lock protocol.
          if ((await readWrapperIfOwned(targetPath)) !== wrapper) {
            return
          }
          await rename(temporary, targetPath)
        } catch {
          // Permission failures retain the old launcher and its packaged compatibility shim.
        } finally {
          await rm(temporary, { force: true }).catch(() => {})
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
      if (!wrapper || !isDesktopManagedWrapper(wrapper)) {
        return null
      }

      return { wrapper, healthy: await isWrapperHealthy(wrapper) }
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

  const script =
    process.platform === 'win32'
      ? buildWindowsWrapperScript(process.execPath, cliScriptPath)
      : buildWrapperScript(process.execPath, cliScriptPath)
  await mkdir(dirname(targetPath), { recursive: true })
  await withCliLauncherLock(targetPath, () =>
    writeFile(targetPath, script, { encoding: 'utf8', mode: 0o755 }),
  )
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
    const wrapper = await readWrapperIfOwned(target)
    if (wrapper && isDesktopManagedWrapper(wrapper)) {
      await rm(target, { force: true })
      return true
    }
    return false
  })
  if (!removed) {
    return await resolveCliPathStatus()
  }
  if (process.platform === 'win32') {
    await removeWindowsUserPathEntry(dirname(status.path))
  }
  return { installed: false, path: null, healthy: false }
}
