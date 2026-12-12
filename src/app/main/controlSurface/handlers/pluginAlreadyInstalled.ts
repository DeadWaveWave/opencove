import { createAppError, type OpenCoveAppError } from '../../../../shared/errors/appError'

/** Matches the plugins context's `PluginAlreadyInstalledError` without importing its internals. */
export function pluginAlreadyInstalled(
  error: unknown,
): { pluginId: string; enabled: boolean | undefined } | null {
  if (
    !(error instanceof Error) ||
    error.name !== 'PluginAlreadyInstalledError' ||
    typeof (error as { pluginId?: unknown }).pluginId !== 'string'
  ) {
    return null
  }
  const { pluginId, enabled } = error as unknown as { pluginId: string; enabled?: unknown }
  return { pluginId, enabled: typeof enabled === 'boolean' ? enabled : undefined }
}

/**
 * Same id, different source or code (a directory or a Git install): reload applies source
 * changes; nothing was installed.
 */
export function alreadyInstalledRefusal(
  pluginId: string,
  personMustReload: boolean,
): OpenCoveAppError {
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
