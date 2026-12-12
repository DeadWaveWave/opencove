import type { OperationId } from '../core/command'
import { CliError } from '../core/errors'
import { editDistance } from '../core/suggestions'
import { commandLine } from '../core/shellWord'

/** Where a person enables plugins and applies their code in the GUI. */
export const PLUGIN_SETTINGS_PLACE = 'in OpenCove under Settings → Plugins'

type Invoke = (id: OperationId, payload: unknown) => Promise<unknown>
type Manifest = {
  id?: unknown
  displayName?: unknown
  version?: unknown
  enabled?: unknown
  status?: unknown
  error?: unknown
  commands?: unknown
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

/** The installed plugin inside a Worker result: a manifest, or `{plugin}` from Git operations. */
function manifestOf(result: unknown): Manifest {
  const value = record(result)
  return (value.plugin && typeof value.plugin === 'object' ? value.plugin : value) as Manifest
}

/**
 * What a plugin mutation changed, then the state the caller acts on: whether the code runs and,
 * when it does not, who it waits for. The manifest stays in `plugin get <id>`.
 */
export function pluginChange(result: unknown): Record<string, unknown> {
  const plugin = manifestOf(result)
  const running = plugin.status === 'ready'
  const changed = record(result).changed
  return {
    changed: typeof changed === 'boolean' ? changed : true,
    id: plugin.id,
    version: plugin.version,
    enabled: plugin.enabled,
    status: plugin.status,
    running,
    ...(running
      ? {}
      : plugin.enabled === false
        ? {
            waitingFor: 'person',
            message: `Not running: plugin ${String(plugin.id)} is disabled; only a person can enable it, ${PLUGIN_SETTINGS_PLACE}.`,
          }
        : plugin.status !== undefined
          ? { message: `Not running: ${String(plugin.error ?? plugin.status)}.` }
          : {}),
    warnings: [],
  }
}

/** One short row per installed plugin; everything else is in `plugin get <id>`. */
export function pluginListRows(result: unknown): Record<string, unknown> {
  const plugins = record(result).plugins
  return {
    ...record(result),
    plugins: (Array.isArray(plugins) ? plugins : []).map((item: Manifest) => ({
      id: item.id,
      name: item.displayName ?? item.id,
      version: item.version,
      enabled: item.enabled,
      status: item.status,
      commands: Array.isArray(item.commands) ? item.commands.length : 0,
    })),
  }
}

function nearMisses(pluginId: string, ids: string[]) {
  return ids
    .map(id => ({ id, distance: editDistance(pluginId, id) }))
    .filter(
      ({ id, distance }) =>
        distance <= Math.max(2, Math.floor(pluginId.length / 3)) ||
        id.includes(pluginId) ||
        pluginId.includes(id),
    )
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 5)
    .map(({ id }) => ({ id, kind: 'plugin' }))
}

/**
 * Turns a Worker plugin failure into what is true now: the plugin is not installed, disabled, or
 * failed. `needsRunning` marks commands that act only on a running plugin (run, open). Any other
 * failure, or one already explained by the Worker, is returned unchanged.
 */
export async function explainPluginFailure(
  invoke: Invoke,
  pluginId: unknown,
  error: unknown,
  needsRunning: boolean,
): Promise<unknown> {
  if (
    typeof pluginId !== 'string' ||
    !(error instanceof CliError) ||
    error.code !== 'plugin.operation_failed' ||
    record(error.details).reason !== undefined
  ) {
    return error
  }
  const listed = await invoke('plugin.list', null).catch(() => null)
  if (!listed) {
    return error
  }
  const plugins = (record(listed).plugins ?? []) as Manifest[]
  const plugin = plugins.find(item => item.id === pluginId)
  if (!plugin) {
    const candidates = nearMisses(
      pluginId,
      plugins.map(item => String(item.id)),
    )
    return new CliError(
      'plugin.not_found',
      1,
      `Plugin ${pluginId} is not installed. Nothing was changed.`,
      candidates.length ? undefined : 'No installed plugin has a similar id.',
      { reason: 'plugin_not_installed', pluginId, candidates },
      error.debugMessage,
      ['opencove plugin list'],
    )
  }
  if (!needsRunning) {
    return error
  }
  if (plugin.enabled === false) {
    return new CliError(
      'plugin.operation_failed',
      1,
      `Plugin ${pluginId} is disabled; a person enables it ${PLUGIN_SETTINGS_PLACE}. Nothing was changed.`,
      undefined,
      { reason: 'plugin_disabled', pluginId, requires: 'person' },
      error.debugMessage,
    )
  }
  if (plugin.status !== 'ready') {
    return new CliError(
      'plugin.operation_failed',
      1,
      `Plugin ${pluginId} is enabled but not running (${String(plugin.error ?? plugin.status)}). Nothing was changed.`,
      undefined,
      { reason: 'plugin_failed', pluginId, status: plugin.status },
      error.debugMessage,
      [commandLine('opencove', 'plugin', 'logs', pluginId)],
    )
  }
  return error
}
