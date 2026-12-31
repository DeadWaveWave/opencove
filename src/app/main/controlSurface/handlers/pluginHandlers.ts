import {
  pluginViewOpenOperation,
  pluginViewCloseOperation,
  pluginViewSetTitleOperation,
  pluginInvokeOperation,
  pluginStorageGetOperation,
  pluginStorageSetOperation,
} from '@shared/contracts/controlSurface/operations/domains/plugin'
import type * as z from 'zod'
import type { SchemaOperation } from '@shared/contracts/controlSurface/operations/defineOperation'
import {
  pluginListOperation,
  pluginDetailsOperation,
  pluginInstallOperation,
  pluginReloadOperation,
  pluginUninstallOperation,
  pluginSetEnabledOperation,
} from '@shared/contracts/controlSurface/operations/domains/plugin'
import { registerOperation, type RawBytesNeedTheEncoder } from '../registerOperation'
import { assertGrantNodeTarget, assertGrantProjectTarget } from '../grantTargetGuard'
import { registerPluginPreferenceHandlers } from './pluginPreferenceHandlers'
import type { PluginDistributionService } from '@contexts/plugins/application/PluginDistributionService'
import type { ControlSurface } from '../controlSurface'
import type { ControlSurfaceHandler } from '../types'
import { createAppError } from '../../../../shared/errors/appError'
import { alreadyInstalledRefusal, pluginAlreadyInstalled } from './pluginAlreadyInstalled'
import { pluginBuildRefusal, pluginBuildRefused } from './pluginBuildRefusal'
import type { PluginInstallationManager } from '@contexts/plugins/application/PluginInstallationManager'
import {
  pluginCodeAuthority,
  pluginCodeStartRefusal,
  pluginCodeStartRefused,
} from '../http/sessionGrantPluginPolicy'

export function registerPluginHandlers(
  controlSurface: ControlSurface,
  manager: PluginInstallationManager,
  distribution?: PluginDistributionService,
): void {
  // Structured refusals built here pass through the generic wrapper unchanged.
  const refusals = new WeakSet<object>()
  const fail = (operationId: string, error: unknown): never => {
    if (error instanceof Error && refusals.has(error)) {
      throw error
    }
    const refused = pluginCodeStartRefused(error)
    if (refused) {
      throw pluginCodeStartRefusal(operationId, refused)
    }
    const build = pluginBuildRefused(error)
    if (build) {
      throw pluginBuildRefusal(operationId, build)
    }
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 2000)
    throw createAppError('plugin.operation_failed', { params: { reason }, debugMessage: reason })
  }
  const registerSchema = <Wire extends z.ZodType, T, R>(
    operation: SchemaOperation<string, 'query' | 'command', Wire, T>,
    handler: Pick<ControlSurfaceHandler<T, R>, 'handle' | 'defaultErrorCode'> &
      RawBytesNeedTheEncoder<string, R>,
  ): void => {
    registerOperation<string, 'query' | 'command', Wire, T, unknown>(controlSurface, operation, {
      ...handler,
      handle: async (ctx, value) => {
        try {
          return await handler.handle(ctx, value)
        } catch (error) {
          return fail(operation.id, error)
        }
      },
    })
  }
  // A view belongs to its plugin node, or (a sidebar or preview view) to its project: below the
  // Operator level only in the caller's project. An unknown view is answered as for anyone.
  const assertViewProject = async (
    ctx: Parameters<ControlSurfaceHandler<unknown, unknown>['handle']>[0],
    operationId: string,
    viewId: string,
  ) => {
    try {
      const target = manager.viewTarget(viewId)
      if (target?.nodeId) {
        await assertGrantNodeTarget(controlSurface, ctx, operationId, target.nodeId)
      } else if (target) {
        assertGrantProjectTarget(ctx, operationId, target.projectId)
      }
    } catch (error) {
      if (error instanceof Error) {
        refusals.add(error)
      }
      throw error
    }
  }
  registerPluginPreferenceHandlers(controlSurface, manager)
  registerSchema(pluginListOperation, {
    handle: async () => ({
      plugins: await manager.list(),
    }),
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginDetailsOperation, {
    handle: async (_ctx, input) => manager.details(input.pluginId),
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginInstallOperation, {
    handle: async (ctx, input) => {
      const authority = pluginCodeAuthority(ctx.requestAuth)
      try {
        return await manager.install(input.directory, authority)
      } catch (error) {
        const installed = pluginAlreadyInstalled(error)
        if (!installed) {
          throw error
        }
        const { pluginId } = installed
        const enabled =
          installed.enabled ??
          (await manager.list().catch(() => [])).some(
            plugin => plugin.id === pluginId && plugin.enabled,
          )
        const refusal = alreadyInstalledRefusal(pluginId, enabled && !authority.mayStartCode)
        refusals.add(refusal)
        throw refusal
      }
    },
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginReloadOperation, {
    handle: async (ctx, input) => {
      const authority = pluginCodeAuthority(ctx.requestAuth)
      return distribution
        ? distribution.rebuild(input.pluginId, authority)
        : manager.reload(input.pluginId, authority)
    },
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginUninstallOperation, {
    handle: async (_ctx, input) => {
      await manager.uninstall(input.pluginId)
      return { ok: true }
    },
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginSetEnabledOperation, {
    handle: async (ctx, input) =>
      manager.setEnabled(input.pluginId, input.enabled, pluginCodeAuthority(ctx.requestAuth)),
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginViewOpenOperation, {
    handle: async (ctx, input) => manager.openView(input, pluginCodeAuthority(ctx.requestAuth)),
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginViewCloseOperation, {
    handle: async (ctx, input) => {
      await assertViewProject(ctx, 'plugin.view.close', input.viewId)
      await manager.closeView(input.viewId)
      return { ok: true }
    },
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginViewSetTitleOperation, {
    handle: async (ctx, input) => {
      await assertViewProject(ctx, 'plugin.view.setTitle', input.viewId)
      manager.setViewTitle(input.viewId, input.title)
      return { ok: true }
    },
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginInvokeOperation, {
    handle: async (_ctx, input) => manager.invoke(input.viewId, input.method, input.params),
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginStorageGetOperation, {
    handle: async (_ctx, input) => manager.storageGet(input.viewId, input.key),
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginStorageSetOperation, {
    handle: async (_ctx, input) => {
      await manager.storageSet(input.viewId, input.key, input.value)
      return { ok: true }
    },
    defaultErrorCode: 'common.invalid_input',
  })
}
