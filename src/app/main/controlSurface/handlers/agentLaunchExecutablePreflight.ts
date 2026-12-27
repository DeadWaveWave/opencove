import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { createAppError } from '../../../../shared/errors/appError'
import type { ResolvedTerminalSpawn } from '../../../../platform/terminal/TerminalProfileResolver.windows'

async function isExecutableFile(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) {
      return false
    }
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Where `execvp` would find `command` with this PATH, or null. A command with a slash is used as
 * written, relative to the working directory, exactly as `execvp` does.
 */
export async function locateLikeExecvp(
  command: string,
  path: string | undefined,
  cwd: string,
): Promise<string | null> {
  if (command.includes('/')) {
    const target = isAbsolute(command) ? command : join(cwd, command)
    return (await isExecutableFile(target)) ? target : null
  }
  for (const directory of (path ?? '').split(delimiter)) {
    const candidate = join(directory || cwd, command)
    if (await isExecutableFile(candidate)) {
      return candidate
    }
  }
  return null
}

/**
 * Refuses an agent launch whose program the PTY cannot start: a direct POSIX spawn of a command
 * that the spawn's own PATH does not hold would print `execvp(3) failed` and exit at once, after
 * the node was already reported as running. Only a direct spawn is judged (the spawned command is
 * the provider's own), with the very PATH and working directory the PTY gets, so it can never
 * refuse a launch that would start. Windows, WSL and shell-wrapped profiles start the program
 * through another process and keep the old behaviour.
 */
export async function assertAgentExecutablePresent(input: {
  provider: string
  command: string
  spawn: Pick<ResolvedTerminalSpawn, 'command' | 'env' | 'cwd' | 'runtimeKind'>
  platform?: NodeJS.Platform
}): Promise<void> {
  const platform = input.platform ?? process.platform
  if (
    platform === 'win32' ||
    input.spawn.runtimeKind !== 'posix' ||
    input.spawn.command !== input.command
  ) {
    return
  }
  const found = await locateLikeExecvp(input.command, input.spawn.env.PATH, input.spawn.cwd)
  if (found) {
    return
  }
  throw createAppError('agent.launch_failed', {
    debugMessage: `${input.provider} is not installed: "${input.command}" was not found on this Worker's PATH. Install it, or set its executable path in Settings → Agent.`,
    details: { reason: 'executable_not_found', provider: input.provider, command: input.command },
  })
}
