import type {
  ControlSurfaceRemoteEndpoint,
  ControlSurfaceRemoteEndpointResolver,
} from '../controlSurface/remote/controlSurfaceHttpClient'
import { invokeControlSurface } from '../controlSurface/remote/controlSurfaceHttpClient'

/**
 * Whether a Space lives on this computer: it has no mount, or its mount is on the `local`
 * endpoint of a Worker that runs here. A remote Home Worker, a remote endpoint, an unknown mount
 * and any error answer no, so a program that runs on this computer is never pointed at a folder
 * of another one.
 */
export function createSpaceLocalityResolver(options: {
  workerIsLocal: boolean
  workerEndpointResolver: ControlSurfaceRemoteEndpointResolver | null
  invoke?: typeof invokeControlSurface
}): (mountId: string | null) => Promise<boolean> {
  const invoke = options.invoke ?? invokeControlSurface

  return async mountId => {
    if (mountId === null) {
      return true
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

      const value = result.value as { endpointId?: unknown } | null
      return value?.endpointId === 'local'
    } catch {
      return false
    }
  }
}
