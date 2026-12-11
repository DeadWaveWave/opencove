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
import { registerOperation } from '../registerOperation'
import { registerPluginPreferenceHandlers } from './pluginPreferenceHandlers'
import type { PluginDistributionService } from '@contexts/plugins/application/PluginDistributionService'
import type { ControlSurface } from '../controlSurface'
import type { ControlSurfaceHandler } from '../types'
import { createAppError, OpenCoveAppError } from '../../../../shared/errors/appError'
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
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 2000)
    throw createAppError('plugin.operation_failed', { params: { reason }, debugMessage: reason })
  }
  const registerSchema = <Wire extends z.ZodType, T, R>(
    operation: SchemaOperation<string, 'query' | 'command', Wire, T>,
    handler: Pick<ControlSurfaceHandler<T, R>, 'handle' | 'defaultErrorCode'>,
  ): void => {
    registerOperation(controlSurface, operation, {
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
        // Matches the plugins context's `PluginAlreadyInstalledError` without importing its internals.
        if (
          !(error instanceof Error) ||
          error.name !== 'PluginAlreadyInstalledError' ||
          typeof (error as { pluginId?: unknown }).pluginId !== 'string'
        ) {
          throw error
        }
        const { pluginId } = error as unknown as { pluginId: string }
        const enabled = (await manager.list().catch(() => [])).some(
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
    handle: async (_ctx, input) => {
      await manager.closeView(input.viewId)
      return { ok: true }
    },
    defaultErrorCode: 'common.invalid_input',
  })
  registerSchema(pluginViewSetTitleOperation, {
    handle: async (_ctx, input) => {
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

/** Same id, different source or code: reload applies source changes; nothing was installed. */
function alreadyInstalledRefusal(pluginId: string, personMustReload: boolean): OpenCoveAppError {
  const reason = personMustReload
    ? `Plugin ${pluginId} is already installed with different code or from another source. Reload applies source changes, and because the plugin is enabled only a person can reload it, in OpenCove under Settings → Plugins; or disable it first. Nothing was changed.`
    : `Plugin ${pluginId} is already installed with different code or from another source. Reload applies source changes. Nothing was changed.`
  return createAppError('plugin.operation_failed', {
    params: { reason },
    debugMessage: reason,
    details: {
      reason: 'plugin_already_installed',
      pluginId,
      next: personMustReload
        ? [`opencove plugin disable ${pluginId}`, `opencove plugin reload ${pluginId}`]
        : [`opencove plugin reload ${pluginId}`],
    },
  })
}
