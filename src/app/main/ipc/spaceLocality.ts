import { posix, win32 } from 'node:path'
import type {
  ControlSurfaceRemoteEndpoint,
  ControlSurfaceRemoteEndpointResolver,
} from '../controlSurface/remote/controlSurfaceHttpClient'
import { invokeControlSurface } from '../controlSurface/remote/controlSurfaceHttpClient'

/** Whether `path` is `root` or lies below it, after normalising `..`; no prefix tricks. */
export function isPathInsideRoot(
  path: string,
  root: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const api = platform === 'win32' ? win32 : posix
  if (!api.isAbsolute(path) || !api.isAbsolute(root)) {
    return false
  }
  const fold = (value: string) =>
    platform === 'win32' || platform === 'darwin' ? value.toLowerCase() : value
  const relative = api.relative(fold(api.resolve(root)), fold(api.resolve(path)))
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${api.sep}`) && !api.isAbsolute(relative))
  )
}

/**
 * Whether a Space lives on this computer, and the given folders belong to it. Without a mount that
 * is true when the Home Worker runs here. With a mount it is true when the mount is on the `local`
 * endpoint of a Worker that runs here and every folder lies inside the mount's root. A remote Home
 * Worker, a remote endpoint, an unknown mount, a folder outside the root and any error answer no,
 * so a program that runs on this computer is never pointed at a folder of another one.
 */
export function createSpaceLocalityResolver(options: {
  workerIsLocal: boolean
  workerEndpointResolver: ControlSurfaceRemoteEndpointResolver | null
  invoke?: typeof invokeControlSurface
  platform?: NodeJS.Platform
}): (mountId: string | null, paths?: string[]) => Promise<boolean> {
  const invoke = options.invoke ?? invokeControlSurface

  return async (mountId, paths = []) => {
    if (mountId === null) {
      return options.workerIsLocal
    }

    if (!options.workerIsLocal || !options.workerEndpointResolver) {
      return false
    }

    try {
      const endpoint: ControlSurfaceRemoteEndpoint | null = await options.workerEndpointResolver()
      if (!endpoint) {
        return false
      }

      const { result } = await invoke(endpoint, {
        kind: 'query',
        id: 'mountTarget.resolve',
        payload: { mountId },
      })
      if (!result || result.ok !== true) {
        return false
      }

      const value = result.value as { endpointId?: unknown; rootPath?: unknown } | null
      if (value?.endpointId !== 'local' || typeof value.rootPath !== 'string') {
        return false
      }
      const rootPath = value.rootPath
      return paths.every(path => isPathInsideRoot(path, rootPath, options.platform))
    } catch {
      return false
    }
  }
}
