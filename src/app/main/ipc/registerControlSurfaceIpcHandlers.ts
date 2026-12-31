import { normalizeClientFeatures } from '../../../shared/contracts/controlSurface/clientFeatures'
import { PluginViewRoutes } from './pluginViewRoutes'
import { app, ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../../shared/contracts/ipc'
import type { ControlSurfaceInvokeRequest } from '../../../shared/contracts/controlSurface'
import type { ControlSurfaceRemoteEndpointResolver } from '../controlSurface/remote/controlSurfaceHttpClient'
import {
  isAppErrorDescriptor,
  createAppError,
  OpenCoveAppError,
} from '../../../shared/errors/appError'
import {
  ControlSurfaceTimeoutError,
  invokeControlSurface,
} from '../controlSurface/remote/controlSurfaceHttpClient'
import { resolveControlSurfaceConnectionInfoFromUserData } from '../controlSurface/remote/resolveControlSurfaceConnectionInfo'
import {
  describeAgentLaunchError,
  logAgentLaunchError,
  logAgentLaunchInfo,
} from '../../../shared/diagnostics/agentLaunchRuntimeDiagnostics'
import { isTestGateEnabled } from '../../../shared/runtime/testGate'
import { registerHandledIpc } from '../../../platform/ipc/registerHandledIpc'
import type { IpcRegistrationDisposable } from './types'

export type RegisterControlSurfaceIpcHandlersOptions = {
  endpointResolver?: ControlSurfaceRemoteEndpointResolver | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeInvokeRequestPayload(payload: unknown): ControlSurfaceInvokeRequest {
  if (!isRecord(payload)) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for control-surface:invoke.',
    })
  }

  const kind = payload.kind
  if (kind !== 'query' && kind !== 'command') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for control-surface:invoke kind.',
    })
  }

  const idRaw = payload.id
  if (typeof idRaw !== 'string' || idRaw.trim().length === 0) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for control-surface:invoke id.',
    })
  }

  return {
    clientFeatures: normalizeClientFeatures(payload.clientFeatures),
    kind,
    id: idRaw.trim(),
    payload: payload.payload,
  }
}

/** Without a clear answer a command may have made its change; a read changed nothing and says so. */
function unclearAnswerError(kind: ControlSurfaceInvokeRequest['kind']): OpenCoveAppError {
  return kind === 'query'
    ? createAppError('worker.unavailable', { debugMessage: 'Home worker gave no clear answer.' })
    : createAppError('common.unexpected', { details: { reason: 'transportFailure' } })
}

export function registerControlSurfaceIpcHandlers(
  options: RegisterControlSurfaceIpcHandlersOptions = {},
): IpcRegistrationDisposable {
  const endpointResolver = options.endpointResolver ?? null
  const viewRoutes = new PluginViewRoutes()
  const observedClients = new Set<number>()

  registerHandledIpc(
    IPC_CHANNELS.controlSurfaceInvoke,
    async (event, payload: unknown): Promise<unknown> => {
      const request = normalizeInvokeRequestPayload(payload)

      // The raw state write approves the roots it carries (#889): it is a test-only operation, so a
      // renderer cannot reach it through this generic pass-through.
      if (request.id === 'sync.writeWorkspaceStateRaw' && !isTestGateEnabled()) {
        throw createAppError('common.forbidden')
      }

      logAgentLaunchInfo(
        'control-surface-ipc-received',
        'Main IPC received a control surface invoke request.',
        {
          kind: request.kind,
          requestId: request.id,
        },
      )

      const pluginConnection = request.id.startsWith('plugin.')
        ? viewRoutes.forRequest(event.sender.id, request)
        : null
      const connection =
        pluginConnection ??
        (endpointResolver ? await endpointResolver() : null) ??
        (await resolveControlSurfaceConnectionInfoFromUserData({
          userDataPath: app.getPath('userData'),
        }))

      if (!connection) {
        logAgentLaunchError(
          'control-surface-ipc-no-endpoint',
          'No control surface endpoint was available for invoke.',
          {
            kind: request.kind,
            requestId: request.id,
          },
        )
        throw createAppError('worker.unavailable', { debugMessage: 'Home worker is unavailable.' })
      }

      logAgentLaunchInfo(
        'control-surface-ipc-endpoint-resolved',
        'Main IPC resolved a control surface endpoint.',
        {
          kind: request.kind,
          requestId: request.id,
          hostname: connection.hostname,
          port: connection.port,
        },
      )

      try {
        const { httpStatus, result } = await invokeControlSurface(
          {
            hostname: connection.hostname,
            port: connection.port,
            token: connection.token,
          },
          request,
          request.id.startsWith('plugin.')
            ? {
                timeoutMs:
                  request.id.startsWith('plugin.git.') ||
                  ['plugin.reload', 'plugin.rollback'].includes(request.id)
                    ? 600_000
                    : 60_000,
              }
            : undefined,
        )

        logAgentLaunchInfo(
          'control-surface-ipc-http-result',
          'Control surface invoke returned an HTTP response.',
          {
            kind: request.kind,
            requestId: request.id,
            httpStatus,
            resultPresent: result !== null,
            resultOk: result?.ok ?? null,
          },
        )

        if (
          httpStatus !== 200 ||
          !result ||
          typeof result.ok !== 'boolean' ||
          (result.ok === false && !isAppErrorDescriptor(result.error))
        ) {
          throw unclearAnswerError(request.kind)
        }

        if (result.ok === false) {
          logAgentLaunchError(
            'control-surface-ipc-result-error',
            'Control surface invoke returned an application error.',
            {
              kind: request.kind,
              requestId: request.id,
              errorCode: result.error.code,
              errorDebugMessage: result.error.debugMessage ?? null,
            },
          )
          throw createAppError(result.error)
        }

        if (request.id === 'plugin.view.open') {
          if (event.sender.isDestroyed()) {
            const viewId = (result.value as Record<string, unknown>)?.viewId
            await invokeControlSurface(
              connection,
              { kind: 'command', id: 'plugin.view.close', payload: { viewId } },
              { timeoutMs: 3000 },
            ).catch(() => undefined)
            throw createAppError('common.unavailable')
          }
          viewRoutes.remember(event.sender.id, result.value, connection)
          if (!observedClients.has(event.sender.id)) {
            const clientId = event.sender.id
            observedClients.add(clientId)
            event.sender.once('destroyed', () => {
              observedClients.delete(clientId)
              for (const route of viewRoutes.removeClient(clientId)) {
                void invokeControlSurface(
                  route.endpoint,
                  { kind: 'command', id: 'plugin.view.close', payload: { viewId: route.viewId } },
                  { timeoutMs: 3000 },
                ).catch(() => undefined)
              }
            })
          }
        }
        if (request.id === 'plugin.view.close') {
          viewRoutes.release(event.sender.id, (request.payload as Record<string, unknown>)?.viewId)
        }
        return result.value
      } catch (error) {
        logAgentLaunchError(
          'control-surface-ipc-invoke-error',
          'Control surface invoke failed before returning a value.',
          {
            kind: request.kind,
            requestId: request.id,
            ...describeAgentLaunchError(error),
          },
        )
        if (error instanceof OpenCoveAppError) {
          throw error
        }
        if (error instanceof ControlSurfaceTimeoutError && request.kind === 'query') {
          throw createAppError('worker.request_timeout', { details: { reason: 'read_timeout' } })
        }

        throw unclearAnswerError(request.kind)
      }
    },
    { defaultErrorCode: 'common.unexpected' },
  )

  registerHandledIpc(
    IPC_CHANNELS.controlSurfacePluginResourceUrl,
    async (event, resourcePath: unknown): Promise<string> =>
      viewRoutes.resourceUrl(event.sender.id, resourcePath),
    { defaultErrorCode: 'common.unexpected' },
  )

  return {
    dispose: () => {
      viewRoutes.clear()
      ipcMain.removeHandler(IPC_CHANNELS.controlSurfaceInvoke)
      ipcMain.removeHandler(IPC_CHANNELS.controlSurfacePluginResourceUrl)
    },
  }
}
