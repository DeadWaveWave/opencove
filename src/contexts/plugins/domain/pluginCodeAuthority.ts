/**
 * Whether the caller may make new plugin code start running: enabling a plugin, publishing code
 * (install, update, apply, reload, rollback) over a plugin that is enabled, or opening a preview,
 * which starts the plugin's backend even while the plugin is disabled. A plugin backend runs
 * unsandboxed and restarts with the Worker, so only a person or an Operator-level agent may start
 * new code.
 */
export type PluginCodeAuthority = { readonly mayStartCode: boolean }

/** A person (Desktop, Web UI or the Worker bearer token); an Operator-level grant has the same. */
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
        ? `A preview of plugin ${pluginId} starts its code; opening one needs the Operator level.`
        : `Plugin ${pluginId} is enabled; starting new code for it needs the Operator level.`,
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
  constructor(
    readonly pluginId: string,
    /** Whether the installed plugin is enabled (its code may run), when the thrower knows it. */
    readonly enabled?: boolean,
  ) {
    super(
      `Plugin ${pluginId} is already installed with different code or from another source; reload applies source changes.`,
    )
    this.name = 'PluginAlreadyInstalledError'
  }
}

/** A Git source whose build step runs repository scripts; what the caller asked to install. */
export interface PluginBuildRequest {
  repository: string
  ref?: string
  /** The plugin directory inside the repository. */
  directory: string
  build: { kind: 'npm' | 'pnpm'; script: string; outputDirectory: string }
}

/**
 * A build runs the repository's own scripts in the Worker's process tree, so it is new code
 * starting: refused, before anything is cloned, for a caller that may not start plugin code.
 */
export class PluginBuildRefusedError extends Error {
  constructor(readonly request: PluginBuildRequest) {
    super(
      `This plugin needs a build step (${request.build.kind} run ${request.build.script}); running build scripts needs the Operator level.`,
    )
    this.name = 'PluginBuildRefusedError'
  }
}

/** Throws when installing or updating from `source` would run a build the caller may not start. */
export function assertMayBuildPluginSource(
  source: {
    repository: string
    ref?: string
    directory?: string
    build?: { kind: 'none' } | PluginBuildRequest['build']
  },
  authority: PluginCodeAuthority,
): void {
  if (!authority.mayStartCode && source.build && source.build.kind !== 'none') {
    throw new PluginBuildRefusedError({
      repository: source.repository,
      ...(source.ref ? { ref: source.ref } : {}),
      directory: source.directory ?? '.',
      build: source.build,
    })
  }
}
