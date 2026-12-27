import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { terminalEnvironment } from '../../../../../shared/runtime/terminalEnvironment.mjs'
import { antigravitySessionStartHookScript } from './AntigravitySessionStartHook'

/** The name of OpenCove's entry in agy's global hooks file. */
export const ANTIGRAVITY_HOOK_NAME = 'opencove-canvas-guidance'
const HOOK_TIMEOUT_SECONDS = 5
const MAX_HOOKS_FILE_BYTES = 1024 * 1024

/**
 * `installed`: the entry is current. `declined`: the user set the entry's `enabled` to false, and
 * it is left alone. `unsupported`: no verified hook command shell on this platform. `error`: the
 * hooks file could not be read, parsed or written; it is left as it was.
 */
export type AntigravityGlobalHookState = 'installed' | 'declined' | 'unsupported' | 'error'

export interface AntigravityGlobalHookInstallerOptions {
  /** Defaults to `~/.gemini/config/hooks.json`, the global file agy reads hooks from. */
  readonly hooksPath?: string
  /** App-owned directory for the hook script; it must outlive every launch. */
  readonly scriptDirectory: string
  readonly runtimeExecutable: string
  readonly platform: NodeJS.Platform
}

/**
 * agy reads hooks only from `~/.gemini/config/hooks.json` and a workspace `.agents/hooks.json`,
 * never from the per-launch `--settings`. This keeps one named SessionStart entry in the global
 * file. The entry does nothing unless the agy process carries an OpenCove launch token: without
 * one it prints `{}` and exits before starting any runtime. Only that entry is ever written; the
 * user's other hooks, an entry they disabled and a file that does not parse are never changed.
 */
export class AntigravityGlobalHookInstaller {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: AntigravityGlobalHookInstallerOptions) {}

  ensure(): Promise<AntigravityGlobalHookState> {
    const next = this.queue.then(
      async () => await this.ensureNow(),
      async () => await this.ensureNow(),
    )
    this.queue = next.catch(() => undefined)
    return next
  }

  /** The command agy runs; POSIX `sh` (https://antigravity.google/docs/hooks/). */
  hookCommand(): string {
    const token = terminalEnvironment.antigravityHookToken
    return [
      // Drain the hook input so agy never writes into a closed pipe.
      `[ -n "\${${token}:-}" ] || { cat >/dev/null; printf '{}\\n'; exit 0; }`,
      `exec env ELECTRON_RUN_AS_NODE=1 ${quotePosix(this.options.runtimeExecutable)} ${quotePosix(
        this.scriptPath(),
      )}`,
    ].join('; ')
  }

  scriptPath(): string {
    return join(this.options.scriptDirectory, 'session-start.mjs')
  }

  private async ensureNow(): Promise<AntigravityGlobalHookState> {
    // cmd.exe quoting and agy's Windows hook runner are not verified.
    if (this.options.platform === 'win32') {
      return 'unsupported'
    }
    try {
      await this.writeScript()
      const hooksPath = await resolveWriteTarget(
        this.options.hooksPath ?? join(homedir(), '.gemini', 'config', 'hooks.json'),
      )
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const current = await readHooksFile(hooksPath)
        if (current === null) {
          return 'error'
        }
        const existing = current.hooks[ANTIGRAVITY_HOOK_NAME]
        if (isRecord(existing) && existing.enabled === false) {
          return 'declined'
        }
        const entry = {
          SessionStart: [
            { type: 'command', command: this.hookCommand(), timeout: HOOK_TIMEOUT_SECONDS },
          ],
        }
        if (isDeepStrictEqual(existing, entry)) {
          return 'installed'
        }
        const written = await replaceIfUnchanged(
          hooksPath,
          current.text,
          `${JSON.stringify({ ...current.hooks, [ANTIGRAVITY_HOOK_NAME]: entry }, null, 2)}\n`,
          current.mode,
        )
        if (written) {
          return 'installed'
        }
        // The file changed while it was being updated; read the user's version again.
      }
      return 'error'
    } catch {
      return 'error'
    }
  }

  private async writeScript(): Promise<void> {
    const path = this.scriptPath()
    const current = await readFile(path, 'utf8').catch(() => null)
    if (current === antigravitySessionStartHookScript) {
      return
    }
    await mkdir(this.options.scriptDirectory, { recursive: true, mode: 0o700 })
    await chmod(this.options.scriptDirectory, 0o700)
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, antigravitySessionStartHookScript, {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx',
      })
      await rename(temporary, path)
    } finally {
      await rm(temporary, { force: true })
    }
  }
}

/** A symlinked hooks file (dotfile managers) is updated where it points, not replaced. */
async function resolveWriteTarget(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return path
    }
    throw error
  }
}

async function readHooksFile(path: string): Promise<{
  text: string | null
  hooks: Record<string, unknown>
  mode: number
} | null> {
  let text: string
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_HOOKS_FILE_BYTES) {
      return null
    }
    text = await readFile(path, 'utf8')
    let parsed: unknown
    try {
      parsed = text.trim().length === 0 ? {} : JSON.parse(text)
    } catch {
      return null
    }
    return isRecord(parsed) ? { text, hooks: parsed, mode: info.mode & 0o777 } : null
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { text: null, hooks: {}, mode: 0o600 }
    }
    return null
  }
}

/** Writes beside the target and renames over it, only if the file still holds `expected`. */
async function replaceIfUnchanged(
  path: string,
  expected: string | null,
  contents: string,
  mode: number,
): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = join(dirname(path), `.hooks.json.opencove-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, contents, { encoding: 'utf8', mode, flag: 'wx' })
    await chmod(temporary, mode)
    const now = await readFile(path, 'utf8').catch(error =>
      (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : Promise.reject(error),
    )
    if (now !== expected) {
      return false
    }
    await rename(temporary, path)
    return true
  } finally {
    await rm(temporary, { force: true })
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function quotePosix(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`
}
