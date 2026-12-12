import { posix } from 'node:path'
import { createAppError, type OpenCoveAppError } from '../../../../shared/errors/appError'
import { shellWord } from '../../../../shared/utils/shellWord'

/** The plugins context's `PluginBuildRequest`: what the refused Git install asked to build. */
interface PluginBuildRequest {
  repository: string
  ref?: string
  directory: string
  build: { kind: 'npm' | 'pnpm'; script: string; outputDirectory: string }
}

/** Matches the plugins context's `PluginBuildRefusedError` without importing its internals. */
export function pluginBuildRefused(error: unknown): PluginBuildRequest | null {
  if (!(error instanceof Error) || error.name !== 'PluginBuildRefusedError') {
    return null
  }
  const { request } = error as unknown as { request?: PluginBuildRequest }
  return request && typeof request.repository === 'string' ? request : null
}

/** The folder `git clone <repository>` creates: the last path segment without `.git`. */
function cloneFolder(repository: string): string {
  const name = repository
    .replace(/[\\/]+$/, '')
    .split(/[\\/:]/)
    .pop()
    ?.replace(/\.git$/i, '')
  return name && /^[\w.-]+$/.test(name) && !/^\.+$/.test(name) ? name : 'plugin'
}

/**
 * The commands a person (or the agent, in its own terminal) runs instead: clone, the same frozen
 * install and build the Worker would run, then install the built directory, which needs no build.
 */
export function pluginBuildRefusal(
  operationId: string,
  request: PluginBuildRequest,
): OpenCoveAppError {
  const { kind, script, outputDirectory } = request.build
  const folder = cloneFolder(request.repository)
  const packageDirectory = posix.join(folder, request.directory)
  const built = posix.join(packageDirectory, outputDirectory)
  const message = `This plugin needs a build step (${kind} run ${script}); OpenCove runs build scripts only for a person. Build it in your own terminal and install the built directory, or ask the user to install it in Settings → Plugins. Nothing was installed.`
  const next = [
    `git clone ${shellWord(request.repository)} ${shellWord(folder)}`,
    ...(request.ref ? [`git -C ${shellWord(folder)} checkout ${shellWord(request.ref)}`] : []),
    kind === 'npm'
      ? `npm --prefix ${shellWord(packageDirectory)} ci --ignore-scripts`
      : `pnpm -C ${shellWord(packageDirectory)} install --frozen-lockfile --ignore-scripts`,
    kind === 'npm'
      ? `npm --prefix ${shellWord(packageDirectory)} run ${shellWord(script)}`
      : `pnpm -C ${shellWord(packageDirectory)} run ${shellWord(script)}`,
    `opencove plugin install ${shellWord(built)}`,
  ]
  return createAppError('common.forbidden', {
    debugMessage: message,
    details: {
      reason: 'operation_denied',
      operationId,
      operationClass: 'human',
      requires: 'person',
      message,
      next,
    },
  })
}
