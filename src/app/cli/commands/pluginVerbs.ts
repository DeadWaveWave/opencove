import { defineCommand, type Command, type CommandContext } from '../core/command'
import { CliError, usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import { option } from './remote'
import { explainPluginFailure } from './pluginOutcomes'

type PluginPreference = {
  id: string
  title?: string
  description?: string
  type: 'string' | 'number' | 'boolean'
  default: unknown
  enum?: unknown[]
  minimum?: number
  maximum?: number
}
type PluginCommandDeclaration = {
  id: string
  title?: string
  description?: string
  target?: 'plugin' | 'window'
  usage?: string
}
type PluginDetails = {
  plugin?: {
    id?: string
    status?: string
    enabled?: boolean
    commands?: PluginCommandDeclaration[]
    preferences?: PluginPreference[]
  }
  logs?: string[]
}

const PLUGIN_ID = /^[a-z][a-z0-9-]*$/
const MAX_LOG_LINES = 100

function pluginIdArgument(value: string): string {
  if (!PLUGIN_ID.test(value)) {
    usage(
      `Invalid plugin ID: ${value}`,
      'A plugin ID is lowercase letters, digits and hyphens, starting with a letter.',
      ['opencove plugin list'],
    )
  }
  return value
}

async function details(ctx: CommandContext, pluginId: string): Promise<PluginDetails> {
  try {
    return (await ctx.invoke('plugin.details', { pluginId })) as PluginDetails
  } catch (error) {
    throw await explainPluginFailure(ctx.invoke, pluginId, error, false)
  }
}

/** The commands a plugin declares, each with the complete command line that runs it. */
export function declaredPluginCommands(pluginId: string, result: PluginDetails) {
  return (result.plugin?.commands ?? []).map(command => ({
    id: command.id,
    title: command.title ?? command.id,
    ...(command.description ? { description: command.description } : {}),
    target: command.target ?? 'plugin',
    ...(command.usage ? { usage: command.usage } : {}),
    run: `opencove plugin run ${pluginId} ${command.id}`,
  }))
}

function declaredPreference(result: PluginDetails, pluginId: string, key: string) {
  const declared = result.plugin?.preferences ?? []
  const preference = declared.find(item => item.id === key)
  if (!preference) {
    throw new CliError(
      'cli.usage',
      2,
      `Plugin ${pluginId} declares no preference "${key}". Nothing was changed.`,
      declared.length
        ? `Declared preferences: ${declared.map(item => item.id).join(', ')}.`
        : 'This plugin declares no preferences.',
      { candidates: declared.map(item => ({ id: item.id, title: item.title ?? item.id })) },
      undefined,
      [`opencove plugin prefs list ${pluginId}`],
    )
  }
  return preference
}

/** Parses a command-line value by the preference's declared type; the Worker validates again. */
export function parsePluginPreferenceValue(preference: PluginPreference, raw: string): unknown {
  const fail = (expected: string): never =>
    usage(
      `Preference ${preference.id} expects ${expected}; got ${JSON.stringify(raw)}. Nothing was changed.`,
      preference.enum?.length
        ? `Allowed values: ${preference.enum.map(value => JSON.stringify(value)).join(', ')}.`
        : undefined,
    )
  let value: unknown = raw
  if (preference.type === 'boolean') {
    value = raw === 'true' ? true : raw === 'false' ? false : fail('true or false')
  } else if (preference.type === 'number') {
    value = raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : fail('a number')
    const number = value as number
    if (
      (preference.minimum !== undefined && number < preference.minimum) ||
      (preference.maximum !== undefined && number > preference.maximum)
    ) {
      fail(`a number from ${preference.minimum ?? '-∞'} to ${preference.maximum ?? '∞'}`)
    }
  }
  if (preference.enum?.length && !preference.enum.includes(value)) {
    fail('one of the allowed values')
  }
  return value
}

const commandFields = ['id', 'title', 'description', 'target', 'usage', 'run']
const preferenceFields = [
  'id',
  'title',
  'description',
  'type',
  'value',
  'default',
  'enum',
  'minimum',
  'maximum',
]

export const pluginVerbCommands: Command[] = [
  defineCommand({
    path: ['plugin', 'commands'],
    summary: 'List the commands a plugin declares and how to run them',
    description:
      'Lists each declared command with its target (plugin backend or window), its free-text usage and the command line that runs it. Usage text is written by the plugin; the plugin validates params itself.',
    examples: [
      'opencove plugin commands sample-clock',
      'opencove plugin commands sample-clock --fields id,usage',
    ],
    connect: true,
    operation: 'plugin.details',
    positionals: [{ name: 'id', required: true }],
    render: declaredOutput(
      commandFields,
      {
        pluginId: 'sample-clock',
        status: 'ready',
        commands: [
          { id: 'status', target: 'plugin', run: 'opencove plugin run sample-clock status' },
        ],
      },
      { listKey: 'commands' },
    ),
    buildInput: ({ positionals }) => ({ pluginId: pluginIdArgument(positionals[0]) }),
    async execute(ctx) {
      const pluginId = ctx.positionals[0]
      const result = await details(ctx, pluginId)
      return {
        pluginId,
        status: result.plugin?.status ?? null,
        commands: declaredPluginCommands(pluginId, result),
      }
    },
  }),
  defineCommand({
    path: ['plugin', 'logs'],
    summary: 'Show recent backend logs of a plugin',
    description: `Prints the most recent backend log lines the Worker kept for this plugin (it keeps the last ${MAX_LOG_LINES}). Logs are not followed and are cleared when the Worker restarts.`,
    examples: ['opencove plugin logs sample-clock', 'opencove plugin logs sample-clock --lines 20'],
    connect: true,
    operation: 'plugin.details',
    positionals: [{ name: 'id', required: true }],
    options: {
      lines: option(`Show at most this many lines (1-${MAX_LOG_LINES})`, 'n', false, 'number'),
    },
    render: declaredOutput(['pluginId', 'status', 'logs'], {
      pluginId: 'sample-clock',
      status: 'ready',
      logs: ['Backend started'],
    }),
    buildInput: ({ positionals, options }) => {
      const lines = options.lines as number | undefined
      if (lines !== undefined && (!Number.isInteger(lines) || lines < 1 || lines > MAX_LOG_LINES)) {
        usage(`--lines must be a whole number from 1 to ${MAX_LOG_LINES}.`)
      }
      return { pluginId: pluginIdArgument(positionals[0]) }
    },
    async execute(ctx) {
      const pluginId = ctx.positionals[0]
      const result = await details(ctx, pluginId)
      const lines = (ctx.options.lines as number | undefined) ?? MAX_LOG_LINES
      return {
        pluginId,
        status: result.plugin?.status ?? null,
        logs: (result.logs ?? []).slice(-lines),
      }
    },
  }),
  defineCommand({
    path: ['plugin', 'prefs', 'list'],
    summary: 'List the preferences a plugin declares with their current values',
    description:
      'Shows every declared preference with its type, default and current value. Change one with opencove plugin prefs set.',
    examples: [
      'opencove plugin prefs list sample-clock',
      'opencove plugin prefs list sample-clock -o table',
    ],
    connect: true,
    // Reads declarations first; plugin.preferences.get keeps its raw api call output.
    operation: 'plugin.details',
    positionals: [{ name: 'id', required: true }],
    render: declaredOutput(
      preferenceFields,
      {
        pluginId: 'sample-clock',
        preferences: [{ id: 'format', type: 'string', value: '24h', default: '24h' }],
      },
      { listKey: 'preferences' },
    ),
    buildInput: ({ positionals }) => ({ pluginId: pluginIdArgument(positionals[0]) }),
    async execute(ctx) {
      const pluginId = ctx.positionals[0]
      const [result, values] = await Promise.all([
        details(ctx, pluginId),
        ctx.invoke('plugin.preferences.get', { pluginId }) as Promise<Record<string, unknown>>,
      ])
      return {
        pluginId,
        preferences: (result.plugin?.preferences ?? []).map(item => ({
          ...item,
          value: values[item.id] ?? item.default,
        })),
      }
    },
  }),
  defineCommand({
    path: ['plugin', 'prefs', 'get'],
    summary: 'Read one plugin preference',
    description: 'Prints the current value of one declared preference.',
    examples: ['opencove plugin prefs get sample-clock format'],
    connect: true,
    // Reads declarations first; plugin.preferences.get keeps its raw api call output.
    operation: 'plugin.details',
    positionals: [
      { name: 'id', required: true },
      { name: 'key', required: true },
    ],
    render: declaredOutput(['pluginId', 'key', 'type', 'value'], {
      pluginId: 'sample-clock',
      key: 'format',
      type: 'string',
      value: '24h',
    }),
    buildInput: ({ positionals }) => ({ pluginId: pluginIdArgument(positionals[0]) }),
    async execute(ctx) {
      const [pluginId, key] = ctx.positionals
      const preference = declaredPreference(await details(ctx, pluginId), pluginId, key)
      const values = (await ctx.invoke('plugin.preferences.get', { pluginId })) as Record<
        string,
        unknown
      >
      return { pluginId, key, type: preference.type, value: values[key] ?? preference.default }
    },
  }),
  defineCommand({
    path: ['plugin', 'prefs', 'set'],
    summary: 'Change one plugin preference',
    description:
      'Saves a declared preference for the whole installation. The value is parsed by the declared type (string, number, or true/false) and checked against its allowed values and range. Setting the current value succeeds with changed: false.',
    examples: [
      'opencove plugin prefs set sample-clock format 12h',
      'opencove plugin prefs set sample-clock interval 30',
    ],
    connect: true,
    mutation: true,
    operation: 'plugin.details',
    positionals: [
      { name: 'id', required: true },
      { name: 'key', required: true },
      { name: 'value', required: true },
    ],
    render: declaredOutput(['changed', 'pluginId', 'key', 'value', 'warnings'], {
      changed: true,
      pluginId: 'sample-clock',
      key: 'format',
      value: '12h',
      warnings: [],
    }),
    buildInput: ({ positionals }) => ({
      pluginId: pluginIdArgument(positionals[0]),
      key: positionals[1],
      value: positionals[2],
    }),
    async execute(ctx) {
      const [pluginId, key, raw] = ctx.positionals
      const preference = declaredPreference(await details(ctx, pluginId), pluginId, key)
      const value = parsePluginPreferenceValue(preference, raw)
      const before = (await ctx.invoke('plugin.preferences.get', { pluginId })) as Record<
        string,
        unknown
      >
      if ((before[key] ?? preference.default) === value) {
        return { changed: false, pluginId, key, value, warnings: [] }
      }
      const after = (await ctx.invoke('plugin.preferences.set', { pluginId, key, value })) as
        | Record<string, unknown>
        | undefined
      return { changed: true, pluginId, key, value: after?.[key] ?? value, warnings: [] }
    },
  }),
]
