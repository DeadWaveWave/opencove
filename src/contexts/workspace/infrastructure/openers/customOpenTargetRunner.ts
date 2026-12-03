import { execFile, spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, readdir, stat } from 'node:fs/promises'
import { posix, win32 } from 'node:path'
import { promisify } from 'node:util'
import type {
  OpenTarget,
  OpenTargetFailureReason,
  WorkspacePathOpener,
} from '../../../../shared/contracts/dto'
import { createAppError, type OpenCoveAppError } from '../../../../shared/errors/appError'
import {
  classifyOpenTargetProgram,
  collectOpenTargetMatchGlobs,
  expandOpenTargetArgs,
  matchOpenTargetGlob,
  toCustomOpenerId,
  type OpenTargetProgramKind,
} from '../../domain/openTarget'

const execFileAsync = promisify(execFile)

const MATCH_LISTING_TIMEOUT_MS = 1000
// Ordered: Windows tries `.exe` before `.com`.
const WINDOWS_RUNNABLE_EXTENSIONS = ['.exe', '.com'] as const
const MAC_OPEN = '/usr/bin/open'

function isRunnableWindowsExtension(extension: string): boolean {
  return (WINDOWS_RUNNABLE_EXTENSIONS as readonly string[]).includes(extension)
}

export interface OpenTargetContext {
  /** The folder the menu was opened for; also the working directory of the program. */
  path: string
  /** The project the folder belongs to; the folder itself when unknown. */
  projectRoot?: string
}

function openTargetError(target: OpenTarget, reason: OpenTargetFailureReason): OpenCoveAppError {
  // Only the target id and the reason: arguments can contain private paths and are never logged.
  return createAppError('workspace.open_target_failed', {
    params: { reason },
    debugMessage: `open target ${target.id} failed: ${reason}`,
  })
}

/** What the runner needs from the machine; tests inject another platform and file system. */
export interface RunnerEnvironment {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  isFile: (path: string) => Promise<boolean>
}

async function isRunnableFile(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) {
      return false
    }
    if (process.platform !== 'win32') {
      await access(path, constants.X_OK)
    }
    return true
  } catch {
    return false
  }
}

function resolveEnvironment(overrides?: Partial<RunnerEnvironment>): RunnerEnvironment {
  return {
    platform: overrides?.platform ?? process.platform,
    env: overrides?.env ?? process.env,
    isFile: overrides?.isFile ?? isRunnableFile,
  }
}

function pathApi(platform: NodeJS.Platform) {
  return platform === 'win32' ? win32 : posix
}

/** One non-recursive listing of the folder, given up on after a second. */
async function listFolder(path: string): Promise<string[] | null> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<null>(resolveTimeout => {
    timer = setTimeout(() => resolveTimeout(null), MATCH_LISTING_TIMEOUT_MS)
  })

  try {
    return await Promise.race([readdir(path).then(names => names.map(String)), timeout])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function createMatchResolver(
  args: readonly string[],
  path: string,
  platform: NodeJS.Platform,
): Promise<(glob: string) => string | null> {
  const globs = collectOpenTargetMatchGlobs(args)
  if (globs.length === 0) {
    return () => null
  }

  const names = (await listFolder(path)) ?? []
  const join = pathApi(platform).join
  const matches = new Map(
    globs.map(glob => {
      const name = matchOpenTargetGlob(names, glob)
      return [glob, name === null ? null : join(path, name)] as const
    }),
  )
  return glob => matches.get(glob) ?? null
}

function mapSpawnError(error: unknown): OpenTargetFailureReason {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === 'ENOENT') {
    return 'program_not_found'
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return 'permission_denied'
  }
  return 'start_failed'
}

async function spawnDetached(
  target: OpenTarget,
  program: string,
  args: string[],
  cwd: string,
): Promise<void> {
  await new Promise<void>((resolveLaunch, reject) => {
    // No shell and no cmd.exe wrapper: the argument list reaches the program as it is.
    const child = spawn(program, args, {
      cwd,
      shell: false,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    })

    const handleError = (error: Error) => {
      reject(openTargetError(target, mapSpawnError(error)))
    }

    child.once('error', handleError)
    child.once('spawn', () => {
      child.removeListener('error', handleError)
      child.unref()
      resolveLaunch()
    })
  })
}

function assertRunnableOnWindows(target: OpenTarget, kind: OpenTargetProgramKind): void {
  // A colon in a command name would name an alternate data stream, never a program.
  if (kind.kind === 'bare' && kind.name.includes(':')) {
    throw openTargetError(target, 'unsupported_program')
  }
  const extension = win32.extname(target.program.trim().replace(/[\\/]+$/, '')).toLowerCase()
  if (extension !== '' && !isRunnableWindowsExtension(extension)) {
    throw openTargetError(target, 'unsupported_program')
  }
}

/**
 * Finds a command name on PATH. Empty and relative PATH entries are skipped and the opened folder
 * is never searched, so a repository cannot supply the program. On Windows only `.exe` and `.com`
 * are tried, in that order.
 */
export async function findProgramOnPath(
  name: string,
  environment: RunnerEnvironment,
): Promise<string | null> {
  const api = pathApi(environment.platform)
  const pathKey = Object.keys(environment.env).find(key =>
    environment.platform === 'win32' ? key.toLowerCase() === 'path' : key === 'PATH',
  )
  const entries = (pathKey ? (environment.env[pathKey] ?? '') : '')
    .split(environment.platform === 'win32' ? ';' : ':')
    .map(entry => (environment.platform === 'win32' ? entry.trim().replace(/^"|"$/g, '') : entry))
    .filter(entry => entry.length > 0 && api.isAbsolute(entry))

  let names = [name]
  if (environment.platform === 'win32') {
    const extension = win32.extname(name).toLowerCase()
    names = isRunnableWindowsExtension(extension)
      ? [name]
      : WINDOWS_RUNNABLE_EXTENSIONS.map(candidate => `${name}${candidate}`)
  }

  for (const directory of entries) {
    for (const candidate of names) {
      const full = api.join(directory, candidate)
      if (await environment.isFile(full)) {
        return full
      }
    }
  }

  return null
}

async function isMacApplication(name: string): Promise<boolean> {
  try {
    await execFileAsync(MAC_OPEN, ['-Ra', name])
    return true
  } catch {
    return false
  }
}

async function openMacApplication(
  target: OpenTarget,
  application: string,
  args: string[],
): Promise<void> {
  try {
    await execFileAsync(MAC_OPEN, ['-a', application, ...args])
  } catch (error) {
    // Only the text `open` prints when it cannot find the application is a reliable "not found".
    const stderr = String((error as { stderr?: unknown } | undefined)?.stderr ?? '')
    throw openTargetError(
      target,
      /unable to find application|can't find application/i.test(stderr)
        ? 'program_not_found'
        : 'start_failed',
    )
  }
}

async function runOnMac(
  target: OpenTarget,
  kind: OpenTargetProgramKind,
  programText: string,
  args: string[],
  context: OpenTargetContext,
  environment: RunnerEnvironment,
): Promise<void> {
  if (programText.toLowerCase().endsWith('.app')) {
    await openMacApplication(target, programText, args)
    return
  }

  if (kind.kind === 'absolute') {
    await spawnDetached(target, kind.path, args, context.path)
    return
  }

  if (kind.kind === 'bare') {
    const found = await findProgramOnPath(kind.name, environment)
    if (found) {
      await spawnDetached(target, found, args, context.path)
      return
    }
    if (await isMacApplication(kind.name)) {
      await openMacApplication(target, kind.name, args)
      return
    }
  }

  throw openTargetError(target, 'program_not_found')
}

/**
 * Runs a stored target for a folder. Throws a typed app error when it cannot start. The program
 * is always resolved to an absolute path by Main first; nothing is looked up in the folder.
 */
export async function runOpenTarget(
  target: OpenTarget,
  context: OpenTargetContext,
  overrides?: Partial<RunnerEnvironment>,
): Promise<void> {
  const environment = resolveEnvironment(overrides)
  const kind = classifyOpenTargetProgram(target.program)
  if (kind.kind === 'relative') {
    throw openTargetError(target, 'relative_program')
  }

  if (environment.platform === 'win32') {
    assertRunnableOnWindows(target, kind)
  }

  const resolveMatch = await createMatchResolver(target.args, context.path, environment.platform)
  const expanded = expandOpenTargetArgs(target.args, {
    path: context.path,
    projectRoot: context.projectRoot ?? context.path,
    matchPath: resolveMatch,
  })
  if (!expanded.ok) {
    throw openTargetError(target, 'no_match')
  }

  if (environment.platform === 'darwin') {
    const programText =
      kind.kind === 'bare' ? kind.name : kind.kind === 'absolute' ? kind.path : target.program
    await runOnMac(target, kind, programText, expanded.args, context, environment)
    return
  }

  let program: string
  if (kind.kind === 'absolute') {
    program = kind.path
  } else {
    const found = await findProgramOnPath(kind.name, environment)
    if (!found) {
      throw openTargetError(target, 'program_not_found')
    }
    program = found
  }

  await spawnDetached(target, program, expanded.args, context.path)
}

/**
 * The custom targets to offer for a folder: enabled ones, in their order. A target whose
 * `{match:}` has no match in the folder is left out; a target whose program is missing is still
 * listed, so the user sees it and gets the error when they run it.
 */
export async function listCustomPathOpeners(
  targets: readonly OpenTarget[],
  context: OpenTargetContext,
): Promise<WorkspacePathOpener[]> {
  const enabled = targets.filter(target => target.enabled)
  const needsListing = enabled.some(target => collectOpenTargetMatchGlobs(target.args).length > 0)
  const names = needsListing ? ((await listFolder(context.path)) ?? []) : []

  return enabled
    .filter(target =>
      collectOpenTargetMatchGlobs(target.args).every(
        glob => matchOpenTargetGlob(names, glob) !== null,
      ),
    )
    .map(target => ({ id: toCustomOpenerId(target.id), label: target.name, kind: 'custom' }))
}
