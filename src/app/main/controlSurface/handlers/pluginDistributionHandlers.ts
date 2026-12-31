import { pluginRepositoryDetailsOperation } from '@shared/contracts/controlSurface/operations/domains/plugin'
import { createAppError } from '@shared/errors/appError'
import type * as z from 'zod'
import type { SchemaOperation } from '@shared/contracts/controlSurface/operations/defineOperation'
import {
  pluginGitInstallOperation,
  pluginSourceOperation,
  pluginGitCheckOperation,
  pluginGitUpdateOperation,
  pluginGitApplyOperation,
  pluginRollbackOperation,
  pluginDiscoverOperation,
} from '@shared/contracts/controlSurface/operations/domains/plugin'
import { registerOperation, type RawBytesNeedTheEncoder } from '../registerOperation'
import type { ControlSurface } from '../controlSurface'
import type { PluginDistributionService } from '@contexts/plugins/application/PluginDistributionService'
import {
  pluginCodeAuthority,
  pluginCodeStartRefusal,
  pluginCodeStartRefused,
} from '../http/sessionGrantPluginPolicy'
import { alreadyInstalledRefusal, pluginAlreadyInstalled } from './pluginAlreadyInstalled'
import { pluginBuildRefusal, pluginBuildRefused } from './pluginBuildRefusal'

export function registerPluginDistributionHandlers(
  surface: ControlSurface,
  service: PluginDistributionService,
): void {
  const fail = (
    operationId: string,
    error: unknown,
    authority: { mayStartCode: boolean },
  ): never => {
    const refused = pluginCodeStartRefused(error)
    if (refused) {
      throw pluginCodeStartRefusal(operationId, refused)
    }
    const build = pluginBuildRefused(error)
    if (build) {
      throw pluginBuildRefusal(operationId, build)
    }
    const installed = pluginAlreadyInstalled(error)
    if (installed) {
      throw alreadyInstalledRefusal(
        installed.pluginId,
        Boolean(installed.enabled) && !authority.mayStartCode,
      )
    }
    const reason = String(error instanceof Error ? error.message : error).slice(0, 2000)
    throw createAppError('plugin.operation_failed', { params: { reason }, debugMessage: reason })
  }

  const registerSchema = <Wire extends z.ZodType, T, R>(
    operation: SchemaOperation<string, 'query' | 'command', Wire, T>,
    handle: ((value: T, authority: { mayStartCode: boolean }) => Promise<R>) &
      RawBytesNeedTheEncoder<string, R>,
  ) =>
    registerOperation<string, 'query' | 'command', Wire, T, unknown>(surface, operation, {
      handle: async (ctx, value) => {
        const authority = pluginCodeAuthority(ctx.requestAuth)
        try {
          return await handle(value, authority)
        } catch (error) {
          return fail(operation.id, error, authority)
        }
      },
      defaultErrorCode: 'plugin.operation_failed',
    })
  registerSchema(pluginGitInstallOperation, (value, authority) => service.install(value, authority))
  registerSchema(pluginSourceOperation, value => service.inspect(value))
  registerSchema(pluginGitCheckOperation, value => service.check(value.pluginId, value.ref))
  registerSchema(pluginGitUpdateOperation, (value, authority) =>
    service.update(value.pluginId, value.ref, authority),
  )
  registerSchema(pluginGitApplyOperation, (value, authority) => service.apply(value, authority))
  registerSchema(pluginRollbackOperation, (value, authority) =>
    service.rollback(value.pluginId, value.revision, authority),
  )
  registerSchema(pluginRepositoryDetailsOperation, value => service.repositoryDetails(value))
  registerSchema(
    pluginDiscoverOperation,

    value => service.discover(value),
  )
}
