import { app } from 'electron'
import type { HomeWorkerConfigDto, HomeWorkerMode } from '../../../shared/contracts/dto'
import type { ControlSurfaceRemoteEndpoint } from '../controlSurface/remote/controlSurfaceHttpClient'
import { resolveControlSurfaceConnectionInfoFromUserData } from '../controlSurface/remote/resolveControlSurfaceConnectionInfo'
import { WORKER_CONTROL_SURFACE_CONNECTION_FILE } from '../../../shared/constants/controlSurface'
import {
  createDefaultHomeWorkerConfig,
  ensureHomeWorkerConfig,
  readHomeWorkerConfig,
} from '../../../contexts/settings/infrastructure/homeWorker/homeWorkerConfig'
import { toAppErrorDescriptor } from '../../../shared/errors/appError'
import { startLocalWorker } from './localWorkerManager'
import { ensureConfigUnderOwnerLock } from './ensureConfigUnderOwnerLock'

function isTruthyEnv(rawValue: string | undefined): boolean {
  if (!rawValue) {
    return false
  }

  return rawValue === '1' || rawValue.toLowerCase() === 'true'
}

function toEndpoint(value: {
  hostname: string
  port: number
  token: string
}): ControlSurfaceRemoteEndpoint {
  return {
    hostname: value.hostname,
    port: value.port,
    token: value.token,
  }
}

export interface HomeWorkerEndpointResolution {
  config: HomeWorkerConfigDto
  effectiveMode: HomeWorkerMode
  endpoint: ControlSurfaceRemoteEndpoint | null
  diagnostics: string[]
}

async function resolveLocalDiscoveryEndpoint(): Promise<ControlSurfaceRemoteEndpoint | null> {
  const workerConnection = await resolveControlSurfaceConnectionInfoFromUserData({
    userDataPath: app.getPath('userData'),
    fileName: WORKER_CONTROL_SURFACE_CONNECTION_FILE,
  })

  return workerConnection ? toEndpoint(workerConnection) : null
}

/** Longer than a Worker with a few terminals needs to leave; the user sees no window meanwhile. */
const OWNER_WITHOUT_CONNECTION_WAIT_MS = 10_000
const OWNER_WITHOUT_CONNECTION_POLL_MS = 250

/**
 * Another Worker owns the profile. While it has published no connection it is leaving (its Desktop
 * crashed or was ended by force) or still starting, so waiting helps. An owner with a connection that
 * this Desktop cannot use stays as it is.
 */
async function startLocalWorkerAfterPreviousOwner(
  deadlineMs = Date.now() + OWNER_WITHOUT_CONNECTION_WAIT_MS,
): ReturnType<typeof startLocalWorker> {
  try {
    return await startLocalWorker()
  } catch (error) {
    if (
      toAppErrorDescriptor(error).code !== 'worker.external_owner_unreachable' ||
      Date.now() >= deadlineMs ||
      (await resolveLocalDiscoveryEndpoint())
    ) {
      throw error
    }
  }
  await new Promise(resolve => setTimeout(resolve, OWNER_WITHOUT_CONNECTION_POLL_MS))
  return await startLocalWorkerAfterPreviousOwner(deadlineMs)
}

/** Rejects with the reason, unless the caller can go on without a Worker (standalone mode). */
async function startLocalWorkerEndpoint(
  diagnostics: string[],
  options: { allowStandaloneMode?: boolean },
): Promise<ControlSurfaceRemoteEndpoint | null> {
  try {
    const status = await startLocalWorkerAfterPreviousOwner()
    if (status.status === 'running' && status.connection) {
      return toEndpoint(status.connection)
    }
    throw new Error('The local Worker was not started because OpenCove is quitting.')
  } catch (error) {
    if (!options.allowStandaloneMode) {
      throw error
    }
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    diagnostics.push(
      `Failed to start local worker: ${detail}`,
      'Home worker mode is local but worker did not start.',
    )
    return null
  }
}

export async function resolveHomeWorkerEndpoint(options: {
  allowConfig: boolean
  allowStandaloneMode?: boolean
  allowRemoteMode?: boolean
}): Promise<HomeWorkerEndpointResolution> {
  const diagnostics: string[] = []
  const fallbackMode = options.allowStandaloneMode ? 'standalone' : 'local'

  const wantsWorkerClientMode = isTruthyEnv(process.env['OPENCOVE_WORKER_CLIENT'])
  if (!options.allowConfig && !wantsWorkerClientMode) {
    const config = createDefaultHomeWorkerConfig({
      allowStandaloneMode: options.allowStandaloneMode,
      allowRemoteMode: options.allowRemoteMode,
    })
    if (config.mode !== 'local') {
      return { config, effectiveMode: config.mode, endpoint: null, diagnostics }
    }

    const endpoint = await startLocalWorkerEndpoint(diagnostics, options)
    return {
      config,
      effectiveMode: endpoint ? 'local' : fallbackMode,
      endpoint,
      diagnostics,
    }
  }

  if (wantsWorkerClientMode) {
    const endpoint = await resolveLocalDiscoveryEndpoint()
    if (endpoint) {
      return {
        config: await readHomeWorkerConfig(app.getPath('userData'), {
          allowStandaloneMode: options.allowStandaloneMode,
          allowRemoteMode: options.allowRemoteMode,
        }),
        effectiveMode: 'local',
        endpoint,
        diagnostics,
      }
    }

    diagnostics.push(
      'OPENCOVE_WORKER_CLIENT=1 but no worker control surface connection file was found.',
    )
    const startedEndpoint = await startLocalWorkerEndpoint(diagnostics, options)
    return {
      config: await readHomeWorkerConfig(app.getPath('userData'), {
        allowStandaloneMode: options.allowStandaloneMode,
        allowRemoteMode: options.allowRemoteMode,
      }),
      effectiveMode: startedEndpoint ? 'local' : fallbackMode,
      endpoint: startedEndpoint,
      diagnostics,
    }
  }

  const config = options.allowConfig
    ? await ensureConfigUnderOwnerLock(app.getPath('userData'), {
        ensure: () =>
          ensureHomeWorkerConfig(app.getPath('userData'), {
            allowStandaloneMode: options.allowStandaloneMode,
            allowRemoteMode: options.allowRemoteMode,
          }),
        read: () =>
          readHomeWorkerConfig(app.getPath('userData'), {
            allowStandaloneMode: options.allowStandaloneMode,
            allowRemoteMode: options.allowRemoteMode,
          }),
      })
    : createDefaultHomeWorkerConfig({
        allowStandaloneMode: options.allowStandaloneMode,
        allowRemoteMode: options.allowRemoteMode,
      })

  if (config.mode === 'remote' && config.remote) {
    return {
      config,
      effectiveMode: 'remote',
      endpoint: toEndpoint(config.remote),
      diagnostics,
    }
  }

  if (config.mode === 'local') {
    const endpoint = await startLocalWorkerEndpoint(diagnostics, options)
    if (endpoint) {
      return {
        config,
        effectiveMode: 'local',
        endpoint,
        diagnostics,
      }
    }

    return {
      config,
      effectiveMode: fallbackMode,
      endpoint: null,
      diagnostics,
    }
  }

  if (config.mode === 'standalone') {
    const localEndpoint = await resolveLocalDiscoveryEndpoint()
    if (localEndpoint) {
      diagnostics.push('Local worker is running; switching Desktop to worker client mode.')
      return { config, effectiveMode: 'local', endpoint: localEndpoint, diagnostics }
    }
  }

  return {
    config,
    effectiveMode: config.mode,
    endpoint: null,
    diagnostics,
  }
}
