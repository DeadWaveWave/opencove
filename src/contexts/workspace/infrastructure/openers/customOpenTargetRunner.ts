import { execFile, spawn } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { posix, win32 } from 'node:path'
import { promisify } from 'node:util'
import type {
  OpenTarget,
  OpenTargetFailureReason,
  WorkspacePathOpener,
} from '../../../../shared/contracts/dto'
import { createAppError, type OpenCoveAppError } from '../../../../shared/errors/appError'
import {
  collectOpenTargetMatchGlobs,
  expandOpenTargetArgs,
  matchOpenTargetGlob,
  toCustomOpenerId,
} from '../../domain/openTarget'

const execFileAsync = promisify(execFile)

const MATCH_LISTING_TIMEOUT_MS = 1000
const WINDOWS_RUNNABLE_EXTENSIONS = new Set(['.exe', '.com'])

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

function pathApi() {
  return process.platform === 'win32' ? win32 : posix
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
): Promise<(glob: string) => string | null> {
  const globs = collectOpenTargetMatchGlobs(args)
  if (globs.length === 0) {
    return () => null
  }

  const names = (await listFolder(path)) ?? []
  const join = pathApi().join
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

async function isOnPath(command: string): Promise<boolean> {
  try {
    await execFileAsync('which', [command])
    return true
  } catch {
    return false
  }
}

async function isMacApplication(name: string): Promise<boolean> {
  try {
    await execFileAsync('open', ['-Ra', name])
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
    await execFileAsync('open', ['-a', application, ...args])
  } catch {
    throw openTargetError(target, 'program_not_found')
  }
}

async function runOnMac(
  target: OpenTarget,
  args: string[],
  context: OpenTargetContext,
): Promise<void> {
  const { program } = target
  if (program.toLowerCase().endsWith('.app')) {
    await openMacApplication(target, program, args)
    return
  }

  const isBareName = !program.includes('/') && !program.includes('.')
  if (!isBareName || (await isOnPath(program))) {
    await spawnDetached(target, program, args, context.path)
    return
  }

  if (await isMacApplication(program)) {
    await openMacApplication(target, program, args)
    return
  }

  throw openTargetError(target, 'program_not_found')
}

function assertRunnableOnWindows(target: OpenTarget): void {
  const extension = win32.extname(target.program).toLowerCase()
  if (extension !== '' && !WINDOWS_RUNNABLE_EXTENSIONS.has(extension)) {
    throw openTargetError(target, 'unsupported_program')
  }
}

/** Runs a stored target for a folder. Throws a typed app error when it cannot start. */
export async function runOpenTarget(target: OpenTarget, context: OpenTargetContext): Promise<void> {
  if (process.platform === 'win32') {
    assertRunnableOnWindows(target)
  }

  const resolveMatch = await createMatchResolver(target.args, context.path)
  const expanded = expandOpenTargetArgs(target.args, {
    path: context.path,
    projectRoot: context.projectRoot ?? context.path,
    matchPath: resolveMatch,
  })
  if (!expanded.ok) {
    throw openTargetError(target, 'no_match')
  }

  if (process.platform === 'darwin') {
    await runOnMac(target, expanded.args, context)
    return
  }

  await spawnDetached(target, target.program, expanded.args, context.path)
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
