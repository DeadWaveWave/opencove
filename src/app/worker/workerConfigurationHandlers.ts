import type { HomeWorkerConfigurationSnapshotDto } from '../../shared/contracts/dto'
import {
  workerConfigGetOperation,
  workerConfigSetOperation,
  workerWebAccessSetSecurityOperation,
  workerWebAccessSetSettingsOperation,
} from '../../shared/contracts/controlSurface/operations/domains/worker'
import { createAppError, toAppErrorDescriptor } from '../../shared/errors/appError'
import type { ControlSurface } from '../main/controlSurface/controlSurface'
import { registerOperation } from '../main/controlSurface/registerOperation'
import type { ControlSurfaceContext } from '../main/controlSurface/types'
import type { WorkerConfigurationOwner } from './workerConfigurationOwner'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** The snapshot without the saved remote token: `{ set: true }` stands in, as for a secret setting. */
export function withoutSavedRemoteToken(snapshot: unknown): unknown {
  if (!isRecord(snapshot) || !isRecord(snapshot.config) || !isRecord(snapshot.config.remote)) {
    return snapshot
  }
  const { token, ...remote } = snapshot.config.remote
  return {
    ...snapshot,
    config: { ...snapshot.config, remote: { ...remote, token: { set: Boolean(token) } } },
  }
}

/**
 * A session grant manages the Worker's configuration without ever being shown the token saved for
 * a remote Worker: not in a result, and not in the snapshot a refused write carries.
 */
async function forCaller(
  ctx: ControlSurfaceContext,
  run: () => Promise<HomeWorkerConfigurationSnapshotDto>,
): Promise<HomeWorkerConfigurationSnapshotDto> {
  if (ctx.requestAuth?.kind !== 'session-grant') {
    return await run()
  }
  try {
    return withoutSavedRemoteToken(await run()) as HomeWorkerConfigurationSnapshotDto
  } catch (error) {
    const descriptor = toAppErrorDescriptor(error, 'worker.unavailable')
    if (!isRecord(descriptor.details) || !('configurationSnapshot' in descriptor.details)) {
      throw error
    }
    throw createAppError({
      ...descriptor,
      details: {
        ...descriptor.details,
        configurationSnapshot: withoutSavedRemoteToken(descriptor.details.configurationSnapshot),
      },
    })
  }
}

export function registerWorkerConfigurationHandlers(
  controlSurface: ControlSurface,
  owner: WorkerConfigurationOwner,
): void {
  registerOperation(controlSurface, workerConfigGetOperation, {
    handle: async ctx => await forCaller(ctx, () => owner.getSnapshot()),
    defaultErrorCode: 'worker.unavailable',
  })
  registerOperation(controlSurface, workerConfigSetOperation, {
    handle: async (ctx, payload) => await forCaller(ctx, () => owner.setConfig(payload)),
    defaultErrorCode: 'worker.unavailable',
  })
  registerOperation(controlSurface, workerWebAccessSetSettingsOperation, {
    handle: async (ctx, payload) => await forCaller(ctx, () => owner.setWebUiSettings(payload)),
    defaultErrorCode: 'worker.unavailable',
  })
  registerOperation(controlSurface, workerWebAccessSetSecurityOperation, {
    handle: async (ctx, payload) => await forCaller(ctx, () => owner.setWebUiSecurity(payload)),
    defaultErrorCode: 'worker.unavailable',
  })
}
