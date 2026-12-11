import { pluginOutputs } from './pluginOutputs'
import { defineCommand, type Command, type CommandContext, type OperationId } from '../core/command'
import { explainPluginFailure, pluginChange, pluginListRows } from './pluginOutcomes'
import { CliError, usage } from '../core/errors'
import type { GetNodeResult } from '../../../shared/contracts/dto/nodeControl'
import { createPluginGuideResult } from '../pluginGuide.mjs'
import { option } from './remote'
import { gitInstallInput, gitInstallOptions, pluginInstallCommand } from './pluginInstall'
import { declaredPluginCommands, pluginVerbCommands } from './pluginVerbs'
const operations = {
  list: 'plugin.list',
  details: 'plugin.details',
  reload: 'plugin.reload',
  uninstall: 'plugin.uninstall',
  enable: 'plugin.setEnabled',
  disable: 'plugin.setEnabled',
  'install-git': 'plugin.git.install',
  source: 'plugin.source',
  check: 'plugin.git.check',
  update: 'plugin.git.update',
  apply: 'plugin.git.apply',
  rollback: 'plugin.rollback',
  discover: 'plugin.discover',
  run: 'plugin.command.run',
  skill: 'plugin.skill.get',
  open: 'plugin.window.open',
  windows: 'plugin.window.list',
  get: 'plugin.details',
} as const satisfies Record<string, OperationId>
const summaries = {
  list: 'List installed plugins',
  details: 'Inspect plugin metadata',
  reload: 'Reload a plugin',
  uninstall: 'Uninstall a plugin',
  enable: 'Enable a plugin and start its code',
  disable: 'Disable a plugin',
  'install-git': 'Install a plugin from a Git repository (same as install <git-url>)',
  source: 'Inspect the plugin source',
  check: 'Check for a plugin update',
  update: 'Prepare a plugin update',
  apply: 'Apply a prepared plugin update',
  rollback: 'Restore a previous plugin revision',
  discover: 'Find available plugins',
  run: 'Run a plugin command',
  skill: 'Read a plugin skill',
  open: 'Open a plugin window',
  windows: 'List plugin windows',
  get: 'Inspect plugin metadata (same as details)',
}
export function resolvePluginCommandTimeout(
  request: { id: string },
  requestedTimeout?: number | null,
) {
  if (requestedTimeout !== null && requestedTimeout !== undefined) {
    return requestedTimeout
  }
  if (
    request.id.startsWith('plugin.git.') ||
    ['plugin.rollback', 'plugin.reload'].includes(request.id)
  ) {
    return 600_000
  }
  return ['plugin.install', 'plugin.command.run'].includes(request.id) ? 60_000 : null
}
const descriptions: Partial<Record<keyof typeof summaries, string>> = {
  run: 'Runs a command the plugin declares and prints its JSON result. List the commands, their usage text and target with opencove plugin commands <id>. Inside OpenCove, window commands without --node or --project use your own project; plugin-wide commands receive no default target. The plugin must be enabled.',
  open: "Creates or reuses the plugin window and focuses it. Inside OpenCove, without --node or --near it opens in your own project and Space; outside OpenCove pass --project. --near places a new window beside a node, in that node's project and Space. The plugin must be enabled.",
}
const examples: Partial<Record<keyof typeof summaries, string[]>> = {
  run: [
    'opencove plugin commands sample-clock',
    'opencove plugin run sample-clock status',
    `opencove plugin run sample-clock set-alarm --params '{"at":"09:30"}'`,
  ],
  open: [
    'opencove plugin open sample-clock',
    'opencove plugin open sample-clock --near @self',
    'opencove plugin open sample-clock --project Review --space Progress',
  ],
}
type Invoke = (id: OperationId, payload: unknown) => Promise<unknown>

/** The window opens in the reference node's project and Space, searching from its right edge. */
async function placeNear(invoke: Invoke, input: Record<string, unknown>, nodeId: string) {
  const { node } = (await invoke('node.get', { nodeId })) as GetNodeResult
  return {
    ...input,
    projectId: input.projectId ?? node.projectId,
    ...(input.spaceId === undefined && node.spaceId ? { spaceId: node.spaceId } : {}),
    anchor: { x: node.frame.x + node.frame.width + 24, y: node.frame.y },
  }
}

/** An undeclared command id fails with the declared commands as candidates. */
async function undeclaredCommand(invoke: Invoke, input: unknown, error: unknown) {
  const { pluginId, commandId } = input as { pluginId: string; commandId: string }
  if (
    !(error instanceof CliError) ||
    !JSON.stringify(error.details ?? error.message).includes('not declared')
  ) {
    return error
  }
  const details = await invoke('plugin.details', { pluginId }).catch(() => null)
  const commands = declaredPluginCommands(
    pluginId,
    (details ?? {}) as Parameters<typeof declaredPluginCommands>[1],
  )
  return new CliError(
    'cli.usage',
    2,
    `Plugin ${pluginId} declares no command "${commandId}". Nothing was run.`,
    commands.length
      ? `Declared commands: ${commands.map(command => command.id).join(', ')}.`
      : 'This plugin declares no commands.',
    { candidates: commands.map(({ id, title, target }) => ({ id, title, target })) },
    undefined,
    [`opencove plugin commands ${pluginId}`],
  )
}

const mappedCommands: Command[] = [
  defineCommand({
    path: ['plugin', 'guide'],
    render: pluginOutputs.guide,
    summary: 'Read the plugin development and usage guide',
    connect: false,
    execute: async () => createPluginGuideResult(),
  }),
  ...Object.entries(operations).map(([name, operation]) =>
    defineCommand({
      path: ['plugin', name],
      render: pluginOutputs[name],
      summary: summaries[name as keyof typeof summaries],
      description: descriptions[name as keyof typeof summaries],
      examples: examples[name as keyof typeof summaries],
      connect: true,
      operation,
      timeoutMs: resolvePluginCommandTimeout({ id: operation }) ?? undefined,
      positionals: (['list', 'discover'].includes(name)
        ? []
        : [
            name === 'install-git' ? 'repository' : name === 'apply' ? 'candidate-id' : 'id',
            ...(['rollback', 'run', 'skill'].includes(name)
              ? [name === 'rollback' ? 'revision' : name === 'run' ? 'command' : 'skill']
              : []),
          ]
      ).map(argument => ({ name: argument, required: true })),
      options: {
        ...(['check', 'update'].includes(name) ? { ref: option('Use this Git ref', 'ref') } : {}),
        ...(name === 'install-git' ? gitInstallOptions : {}),
        ...(name === 'discover' ? { query: option('Search for plugins', 'text') } : {}),
        ...(['run', 'open', 'windows'].includes(name)
          ? {
              project: {
                ...option('Select the project', 'id'),
                ...(name === 'run' ? { defaultSelf: false } : {}),
                ...(name === 'open' ? { defaultSelfUnless: ['node', 'near'] } : {}),
              },
            }
          : {}),
        ...(['run', 'open'].includes(name)
          ? { node: option('Select an existing plugin window', 'id') }
          : {}),
        ...(name === 'open'
          ? {
              space: {
                ...option(
                  'Place a new window here, or narrow an existing node lookup to this space',
                  'id',
                ),
                defaultSelfUnless: ['node', 'near'],
              },
              near: {
                type: 'string' as const,
                selector: 'node' as const,
                valueName: 'selector',
                description: 'Place a new window beside this node, in its project and Space',
                conflicts: ['node'],
              },
            }
          : {}),
        ...(name === 'run'
          ? {
              view: option('Select the plugin view', 'id'),
              params: {
                ...option('Pass command parameters as JSON', 'json', false, 'json'),
                fileVariant: true as const,
              },
            }
          : {}),
      },
      buildInput: ({ positionals: p, options: o }) => {
        if (name === 'list') {
          return null
        }
        if (name === 'discover') {
          return { query: o.query ?? '' }
        }
        if (name === 'apply') {
          return { candidateId: p[0] }
        }
        if (name === 'install-git') {
          return gitInstallInput(p[0], o)
        }
        if (
          ['run', 'skill', 'open', 'windows'].includes(name) &&
          (!/^[a-z][a-z0-9-]*$/.test(p[0]) ||
            (p[1] !== undefined && !/^[a-z][a-z0-9.-]*$/.test(p[1])))
        ) {
          usage('Invalid plugin or contribution ID', undefined, [`opencove plugin ${name} --help`])
        }
        if (name === 'run' && Buffer.byteLength(JSON.stringify(o.params ?? null)) > 1024 * 1024) {
          usage('Plugin --params exceeds 1 MiB', 'Pass a smaller JSON value.')
        }
        return {
          pluginId: p[0],
          ...Object.fromEntries(
            ['project', 'node', 'view', 'space']
              .filter(
                k =>
                  o[k] !== undefined &&
                  (k !== 'space' || (name === 'open' && o.node === undefined)),
              )
              .map(k => [`${k}Id`, o[k]]),
          ),
          ...(o.ref !== undefined ? { ref: o.ref } : {}),
          ...(name === 'rollback' ? { revision: p[1] } : {}),
          ...(name === 'skill' ? { skillId: p[1] } : {}),
          ...(name === 'run' ? { commandId: p[1], params: o.params ?? null } : {}),
          ...(['enable', 'disable'].includes(name) ? { enabled: name === 'enable' } : {}),
        }
      },
      async execute(ctx) {
        const pluginId = (ctx.input as { pluginId?: unknown } | null)?.pluginId
        let result: unknown
        try {
          result = await executeMapped(name, operation, ctx)
        } catch (error) {
          throw await explainPluginFailure(
            ctx.invoke,
            pluginId,
            error,
            ['run', 'open'].includes(name),
          )
        }
        if (name === 'list') {
          return pluginListRows(result)
        }
        if (name === 'uninstall') {
          return { changed: true, id: pluginId, warnings: [] }
        }
        return CHANGE_RESULTS.has(name) ? pluginChange(result) : result
      },
    }),
  ),
]

/** Mutations whose result is what changed and the plugin's state, not its manifest. */
const CHANGE_RESULTS = new Set([
  'enable',
  'disable',
  'reload',
  'install-git',
  'update',
  'apply',
  'rollback',
])

async function executeMapped(
  name: string,
  operation: OperationId,
  { invoke, input, options, io, self }: CommandContext,
): Promise<unknown> {
  if (
    name === 'run' &&
    io.env.OPENCOVE_ENV === '1' &&
    options.project === undefined &&
    options.node === undefined
  ) {
    const request = input as { pluginId: string; commandId: string }
    const details = (await invoke('plugin.details', { pluginId: request.pluginId })) as {
      plugin?: {
        revision?: string
        runtimeGeneration?: number
        commands?: { id: string; target: 'plugin' | 'window' }[]
      }
    }
    input = {
      ...request,
      expectedRevision: details.plugin?.revision,
      expectedRuntimeGeneration: details.plugin?.runtimeGeneration,
    }
    if (
      details.plugin?.commands?.find(command => command.id === request.commandId)?.target ===
      'window'
    ) {
      input = {
        ...(input as object),
        projectId: await self('project'),
      }
    }
  }
  if (name === 'open' && typeof options.near === 'string') {
    input = await placeNear(invoke, input as Record<string, unknown>, options.near)
  }
  let result: unknown
  try {
    result = await invoke(operation, input)
  } catch (error) {
    throw name === 'run' ? await undeclaredCommand(invoke, input, error) : error
  }
  if (
    result &&
    typeof result === 'object' &&
    'status' in result &&
    ['failed', 'conflict'].includes(String(result.status))
  ) {
    throw new CliError(
      'plugin.failed',
      1,
      'Plugin operation needs attention',
      'Inspect the candidate details before retrying.',
      result,
    )
  }
  return result
}
export const pluginCommands: Command[] = [
  // guide, list, details, then install: help keeps its established order.
  ...mappedCommands.slice(0, 3),
  pluginInstallCommand,
  ...mappedCommands.slice(3),
  ...pluginVerbCommands,
]
