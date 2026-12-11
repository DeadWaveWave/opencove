/**
 * Whether the caller may make new plugin code start running: enabling a plugin, publishing code
 * (install, update, apply, reload, rollback) over a plugin that is enabled, or opening a preview,
 * which starts the plugin's backend even while the plugin is disabled. A plugin backend runs
 * unsandboxed and restarts with the Worker, so only a person may start new code; an agent may still
 * install, update or roll back a plugin that stays disabled.
 */
export type PluginCodeAuthority = { readonly mayStartCode: boolean }

/** A person (Desktop, Web UI or the Worker bearer token). */
export const PERSON_PLUGIN_CODE_AUTHORITY: PluginCodeAuthority = { mayStartCode: true }

/** What would have started the code: publishing over an enabled plugin, or a preview. */
export type PluginCodeStart = 'publish' | 'preview'

/** Raised inside the installation transaction, so the plugin state it judged cannot change. */
export class PluginCodeStartRefusedError extends Error {
  constructor(
    readonly pluginId: string,
    readonly start: PluginCodeStart = 'publish',
  ) {
    super(
      start === 'preview'
        ? `A preview of plugin ${pluginId} starts its code; only a person can open one.`
        : `Plugin ${pluginId} is enabled; only a person can start new code for it.`,
    )
    this.name = 'PluginCodeStartRefusedError'
  }
}

/** Throws when publishing over `enabled` would start new code the caller may not start. */
export function assertMayPublishPluginCode(
  pluginId: string,
  enabled: boolean,
  authority: PluginCodeAuthority,
): void {
  if (enabled && !authority.mayStartCode) {
    throw new PluginCodeStartRefusedError(pluginId)
  }
}

/** A preview starts its own backend from the installed code, enabled or not. */
export function assertMayStartPluginPreview(
  pluginId: string,
  authority: PluginCodeAuthority,
): void {
  if (!authority.mayStartCode) {
    throw new PluginCodeStartRefusedError(pluginId, 'preview')
  }
}

/** Installing over an installed plugin whose source or code differs; reload applies source changes. */
export class PluginAlreadyInstalledError extends Error {
  constructor(readonly pluginId: string) {
    super(
      `Plugin ${pluginId} is already installed with different code or from another source; reload applies source changes.`,
    )
    this.name = 'PluginAlreadyInstalledError'
  }
}
