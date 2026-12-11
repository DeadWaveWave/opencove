import { createAppError, type OpenCoveAppError } from '../../../../shared/errors/appError'
import type { RequestAuth } from './requestAuth'
import type { GrantCheckDeps } from './sessionGrantPolicy'

/** Where a person enables plugins and applies their code in the GUI. */
const PLUGIN_SETTINGS_PLACE = 'in OpenCove under Settings → Plugins'

/**
 * A session grant never starts plugin code; every other caller is a person. Structurally the
 * plugins context's `PluginCodeAuthority`, which the installation transaction judges.
 */
export function pluginCodeAuthority(auth: RequestAuth | undefined): { mayStartCode: boolean } {
  return { mayStartCode: auth?.kind !== 'session-grant' }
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

function humanOnly(operationId: string, message: string): OpenCoveAppError {
  return createAppError('common.forbidden', {
    debugMessage: message,
    details: {
      reason: 'operation_denied',
      operationId,
      operationClass: 'human',
      requires: 'person',
      message,
    },
  })
}

/** `plugin.setEnabled`: an agent may disable a plugin, never enable one. */
export function checkPluginSetEnabled(payload: unknown, { operationId }: GrantCheckDeps): void {
  const value = payload as { pluginId?: unknown; enabled?: unknown }
  if (value.enabled !== false) {
    const id = typeof value.pluginId === 'string' ? value.pluginId : '<id>'
    throw humanOnly(
      operationId,
      `Enabling plugin ${id} starts its code, which runs with more authority than an agent; only a person can enable a plugin, ${PLUGIN_SETTINGS_PLACE}. Nothing was changed.`,
    )
  }
}

/** New plugin code a grant asked to start, refused inside the installation transaction. */
export function pluginCodeStartRefusal(
  operationId: string,
  { pluginId, start }: PluginCodeStartRefused,
): OpenCoveAppError {
  return humanOnly(
    operationId,
    start === 'preview'
      ? `A preview of plugin ${pluginId} starts the plugin's code; only a person can open one, ${PLUGIN_SETTINGS_PLACE}. Nothing was changed.`
      : `Plugin ${pluginId} is enabled, and applying new code to an enabled plugin starts that code; only a person can do this, ${PLUGIN_SETTINGS_PLACE}. Disable it first with opencove plugin disable ${pluginId}, or ask the user to apply it. Nothing was changed.`,
  )
}
