import { defineCommand, type CommandArgs, type CommandContext } from '../core/command'
import { CliError, usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'

const settingFields = [
  'key',
  'section',
  'title',
  'type',
  'value',
  'default',
  'changed',
  'sensitivity',
  'access',
  'effect',
]
const key = { name: 'key', required: true }
const settingsReasons = new Set([
  'unknown_setting',
  'unknown_setting_entry',
  'unknown_setting_section',
  'setting_value_not_canonical',
  'missing_setting_value',
  'duplicate_setting',
  'human_only_setting',
])

/** Rewrap the Worker's settings refusals so stderr carries its own sentence and next command. */
async function invokeSettings(
  ctx: CommandContext,
  id: Parameters<CommandContext['invoke']>[0],
  payload: unknown,
) {
  try {
    return await ctx.invoke(id, payload)
  } catch (error) {
    const details = error instanceof CliError ? (error.details as Record<string, unknown>) : null
    if (!(error instanceof CliError) || !settingsReasons.has(String(details?.reason))) {
      throw error
    }
    const message =
      typeof details?.message === 'string'
        ? details.message
        : error.message.replace(`Invalid input for ${id}: `, '')
    throw new CliError(
      error.code,
      error.exitCode,
      message,
      typeof details?.hint === 'string' ? details.hint : undefined,
      error.details,
    )
  }
}

type ValueKind = 'boolean' | 'number' | 'text' | 'json'

/** How to read `<value>`, from the Worker's own descriptor so a newer Worker's keys parse too. */
function valueKind(row: { key?: unknown; type?: unknown; value?: unknown }): ValueKind {
  const type = String(row.type ?? '')
  const entry = typeof row.key === 'string' && row.key.includes('.')
  if (entry) {
    const value = typeof row.value
    return value === 'boolean'
      ? 'boolean'
      : value === 'number'
        ? 'number'
        : value === 'string'
          ? 'text'
          : 'json'
  }
  return type === 'boolean'
    ? 'boolean'
    : type.startsWith('number')
      ? 'number'
      : type.startsWith('enum') || type.startsWith('string')
        ? 'text'
        : 'json'
}

function parseJson(text: string, path: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    usage(
      `The value for ${path} must be JSON. Nothing was changed.`,
      `Example: opencove settings set ${path} --json '<json>'`,
    )
  }
}

function parseSettingValue(path: string, text: string, kind: ValueKind): unknown {
  if (kind === 'boolean') {
    const normalized = text.trim().toLowerCase()
    if (normalized === 'true' || normalized === 'on') {
      return true
    }
    if (normalized === 'false' || normalized === 'off') {
      return false
    }
    usage(`The value for ${path} must be true or false. Nothing was changed.`)
  }
  if (kind === 'number') {
    const value = Number(text.trim())
    if (text.trim() === '' || !Number.isFinite(value)) {
      usage(`The value for ${path} must be a number. Nothing was changed.`)
    }
    return value
  }
  return kind === 'json' ? parseJson(text, path) : text
}

/** Local checks only; without --json the value stays text until the Worker names its type. */
function settingValueInput({ positionals, options }: CommandArgs) {
  const [path, positional] = positionals
  const option = options.value
  if (option !== undefined && positional !== undefined) {
    usage('Pass the value as an argument or with --value/--value-file, not both.')
  }
  if (option === undefined && positional === undefined) {
    usage(
      `Missing the value for ${path}.`,
      `Run "opencove settings get ${path}" to see its type, or "opencove settings reset ${path}".`,
    )
  }
  // A file ends with a newline; the value itself does not.
  const text = positional ?? String(option).replace(/\r?\n$/, '')
  return { key: path, value: options.json === true ? parseJson(text, path) : text }
}

const writeOutput = declaredOutput(
  ['changed', 'key', 'value', 'previous', 'effect', 'revision', 'alsoChanged', 'warnings'],
  { changed: true, key: 'uiFontSize', value: 20, previous: 18, effect: 'live', revision: 12 },
)

export const settingsCommands = [
  defineCommand({
    path: ['settings', 'list'],
    summary: 'List settings with their value and who may change them',
    description:
      'Lists every OpenCove setting: key, Settings page (section), type, current value and agent access (write, read or human only). Secret values show {"set":true|false}; private content is hidden from collaborator agents. Project settings, Worker and Web access settings are not listed.',
    connect: true,
    operation: 'settings.list',
    requireOperationDiscovery: true,
    options: {
      search: {
        type: 'string',
        valueName: 'text',
        description: 'Match words in the key, title, page or aliases',
      },
      section: {
        type: 'string',
        valueName: 'name',
        description:
          'Only settings on this page: general, appearance, canvas, agent, plugins, terminal, quick-actions, worker, advanced or internal',
      },
      changed: { type: 'boolean', description: 'Only settings that differ from their default' },
    },
    buildInput: ({ options: o }) => ({
      ...(o.search !== undefined ? { search: o.search } : {}),
      ...(o.section !== undefined ? { section: o.section } : {}),
      ...(o.changed === true ? { changedOnly: true } : {}),
    }),
    render: {
      listKey: 'settings',
      fields: settingFields,
      columns: ['key', 'section', 'type', 'value', 'access'],
      examples: [
        'opencove settings list --search font -o table',
        '{"revision":12,"total":3,"settings":[{"key":"uiFontSize","value":18}]}',
      ],
    },
    examples: [
      'opencove settings list --search theme',
      'opencove settings list --section canvas -o table',
      'opencove settings list --changed',
    ],
  }),
  defineCommand({
    path: ['settings', 'get'],
    summary: 'Read one setting',
    description:
      'Shows the current value, default, type, Settings page and agent access of one setting. Use key.entry for a per-provider entry, such as customModelByProvider.codex.',
    connect: true,
    operation: 'settings.get',
    requireOperationDiscovery: true,
    positionals: [key],
    buildInput: ({ positionals }) => ({ key: positionals[0] }),
    async execute(ctx) {
      return invokeSettings(ctx, 'settings.get', ctx.input)
    },
    render: declaredOutput([...settingFields, 'revision'], { key: 'uiFontSize', value: 18 }),
    examples: [
      'opencove settings get uiFontSize',
      'opencove settings get customModelByProvider.codex',
    ],
  }),
  defineCommand({
    path: ['settings', 'set'],
    summary: 'Change one setting',
    usage: '<key> (<value> | --value <text> | --value-file <path|->) [--json]',
    description:
      'Sets a setting to an exact value. A value OpenCove would not keep as given (out of range, unknown choice, untrimmed text) is refused and nothing changes. Booleans take true or false; lists, maps and objects take JSON and are replaced whole. Human-only settings, such as Full Access Mode and agent environment variables, can only be changed by a person in Settings.',
    connect: true,
    mutation: true,
    operation: 'settings.set',
    requireOperationDiscovery: true,
    positionals: [key, { name: 'value' }],
    options: {
      json: { type: 'boolean', description: 'Parse the value as JSON, for lists, maps or null' },
      value: {
        type: 'string',
        valueName: 'text',
        fileVariant: true,
        description: 'Pass the value as an option, for text that starts with a dash',
      },
    },
    buildInput: settingValueInput,
    async execute(ctx) {
      const input = ctx.input as { key: string; value: unknown }
      if (ctx.options.json === true) {
        return invokeSettings(ctx, 'settings.set', input)
      }
      const row = (await invokeSettings(ctx, 'settings.get', { key: input.key })) as Record<
        string,
        unknown
      >
      return invokeSettings(ctx, 'settings.set', {
        key: input.key,
        value: parseSettingValue(input.key, String(input.value), valueKind(row)),
      })
    },
    render: writeOutput,
    examples: [
      'opencove settings set uiFontSize 20',
      'opencove settings set canvasWheelBehavior pan',
      'opencove settings set taskTagOptions --json \'["feature","bug"]\'',
    ],
  }),
  defineCommand({
    path: ['settings', 'reset'],
    summary: 'Return one setting to its default',
    description:
      'Sets a setting, or one key.entry, back to its default. Human-only settings can only be reset by a person in Settings.',
    connect: true,
    mutation: true,
    operation: 'settings.reset',
    requireOperationDiscovery: true,
    positionals: [key],
    buildInput: ({ positionals }) => ({ key: positionals[0] }),
    async execute(ctx) {
      return invokeSettings(ctx, 'settings.reset', ctx.input)
    },
    render: writeOutput,
    examples: ['opencove settings reset uiFontSize'],
  }),
]
