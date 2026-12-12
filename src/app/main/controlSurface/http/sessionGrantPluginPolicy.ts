import { createAppError, type OpenCoveAppError } from '../../../../shared/errors/appError'
import type { RequestAuth } from './requestAuth'

/**
 * Who may start plugin code: a person, and a session grant at the Operator level; any other
 * grant never does. Structurally the plugins context's `PluginCodeAuthority`, which the
 * installation transaction judges.
 */
export function pluginCodeAuthority(auth: RequestAuth | undefined): { mayStartCode: boolean } {
  return { mayStartCode: auth?.kind !== 'session-grant' || auth.control?.level === 'operator' }
}

/** What the refused call would have started: code published over an enabled plugin, or a preview. */
export interface PluginCodeStartRefused {
  pluginId: string
  start: 'publish' | 'preview'
}

/** Matches the plugins context's `PluginCodeStartRefusedError` without importing its internals. */
export function pluginCodeStartRefused(error: unknown): PluginCodeStartRefused | null {
  if (
    !(error instanceof Error) ||
    error.name !== 'PluginCodeStartRefusedError' ||
    typeof (error as { pluginId?: unknown }).pluginId !== 'string'
  ) {
    return null
  }
  const { pluginId, start } = error as unknown as { pluginId: string; start?: unknown }
  return { pluginId, start: start === 'preview' ? 'preview' : 'publish' }
}

function operatorOnly(operationId: string, message: string): OpenCoveAppError {
  return createAppError('common.forbidden', {
    debugMessage: message,
    details: {
      reason: 'operation_denied',
      operationId,
      operationClass: 'configure',
      requires: 'operator_level',
      message,
    },
  })
}

/** New plugin code a grant asked to start, refused inside the installation transaction. */
export function pluginCodeStartRefusal(
  operationId: string,
  { pluginId, start }: PluginCodeStartRefused,
): OpenCoveAppError {
  return operatorOnly(
    operationId,
    start === 'preview'
      ? `A preview of plugin ${pluginId} starts the plugin's code; opening one needs the Operator agent control level. Nothing was changed.`
      : `Plugin ${pluginId} is enabled, and applying new code to an enabled plugin starts that code; this needs the Operator agent control level. Nothing was changed.`,
  )
}
