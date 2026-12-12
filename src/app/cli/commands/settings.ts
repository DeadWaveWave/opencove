import { defineCommand, type CommandArgs, type CommandContext } from '../core/command'
import { CliError, usage } from '../core/errors'
import { commandLine } from '../core/shellWord'
import { visibleText } from '../core/visibleText'
import { declaredOutput } from './declaredOutput'

/** Every field `settings get` returns; `settings list` rows carry the first five (+changed). */
const settingFields = [
  'key',
  'title',
  'section',
  'value',
  'access',
  'changed',
  'page',
  'type',
  'allowed',
  'default',
  'effect',
  'effectNote',
  'sensitivity',
  'aliases',
  'notice',
]
/** The parser has no rest slot: these optional slots take the words of `settings list <words…>`. */
const searchWords = Array.from({ length: 8 }, () => ({ name: 'words' }))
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

/**
 * Rewrap the Worker's settings refusals so stderr carries its own sentence; the Worker's next
 * commands and debug message are kept, and `withNext` may put a better command first.
 */
async function invokeSettings(
  ctx: CommandContext,
  id: Parameters<CommandContext['invoke']>[0],
  payload: unknown,
  withNext: (details: Record<string, unknown> | null) => string[] = () => [],
) {
  try {
    return await ctx.invoke(id, payload)
  } catch (error) {
    const details = error instanceof CliError ? (error.details as Record<string, unknown>) : null
    const settingKey = (payload as { key?: unknown } | undefined)?.key
    if (
      error instanceof CliError &&
      error.exitCode === 4 &&
      id !== 'settings.get' &&
      !settingsReasons.has(String(details?.reason)) &&
      typeof settingKey === 'string'
    ) {
      // Not allowed to write (the agent control level): reading the key still is, so the caller
      // can report its current value.
      error.next = [commandLine('opencove', 'settings', 'get', settingKey), ...(error.next ?? [])]
      throw error
    }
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
      error.debugMessage,
      [...withNext(details), ...(error.next ?? [])],
    )
  }
}

/** Flags of these commands that take no value: the word after one is not that flag's value. */
const VALUELESS_FLAGS = new Set(['--dry-run', '--json', '-q', '--quiet', '--pretty', '--full'])

/**
 * Where the key stands among the caller's words: the first word after `settings <verb>` that is
 * the typed key and not the value of an option. -1 when that cannot be told, and then no
 * corrected command is printed.
 */
function keyPosition(argv: readonly string[], verb: string, typed: string): number {
  const path = argv.findIndex((word, index) => word === 'settings' && argv[index + 1] === verb)
  if (path === -1) {
    return -1
  }
  let free = false
  for (let index = path + 2; index < argv.length; index++) {
    const word = argv[index]
    if (!free && word === '--') {
      free = true
      continue
    }
    const before = argv[index - 1]
    // "-" is a value (stdin), and "-ojson" carries its own.
    const optionValue =
      !free &&
      before.startsWith('-') &&
      before !== '-' &&
      !before.includes('=') &&
      !/^-o\w/.test(before) &&
      !VALUELESS_FLAGS.has(before)
    if (word === typed && !optionValue) {
      return index
    }
  }
  return -1
}

/**
 * For an unknown key the Worker says is one key written another way (`details.closest`): the
 * caller's own words with that key in the key's place. A key that only resembles others gets
 * no such command — the Worker's reads follow instead, so a resemblance never becomes a write.
 */
function withClosestKey(ctx: CommandContext, verb: 'set' | 'reset', typed: string) {
  return (details: Record<string, unknown> | null) => {
    const closest = details?.reason === 'unknown_setting' ? details.closest : undefined
    const candidates = Array.isArray(details?.candidates) ? details.candidates : []
    // The Worker names a key (or key.entry) from its own list; anything else is not printed.
    if (
      typeof closest !== 'string' ||
      !/^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z0-9_-]+)?$/.test(closest) ||
      !candidates.includes(closest.split('.')[0])
    ) {
      return []
    }
    const at = ctx.argv ? keyPosition(ctx.argv, verb, typed) : -1
    return at === -1
      ? []
      : [
          commandLine(
            'opencove',
            ...ctx.argv!.map((word, index) => (index === at ? closest : word)),
          ),
        ]
  }
}

/** The value's words, unquoted: a value that starts with a dash goes after --value. */
function valueWords(text: string): string[] {
  return text.startsWith('-') ? ['--value', text] : [text]
}

/** A complete command that sets the row's default, when the default is a plain value. */
function exampleCommand(path: string, row: Record<string, unknown>): string[] {
  const value = row.default
  return typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string'
    ? [commandLine('opencove', 'settings', 'set', path, ...valueWords(String(value)))]
    : []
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
      'Quote the JSON as one shell word; settings get shows the current value in the same shape.',
      [commandLine('opencove', 'settings', 'get', path)],
    )
  }
}

/** The words every settings boolean accepts. */
const BOOLEAN_WORDS: Readonly<Record<string, boolean>> = {
  true: true,
  on: true,
  false: false,
  off: false,
}

function parseSettingValue(
  path: string,
  text: string,
  kind: ValueKind,
  row: Record<string, unknown>,
): unknown {
  const allowed = typeof row.allowed === 'string' ? `: ${row.allowed}` : ''
  if (kind === 'boolean') {
    const value = BOOLEAN_WORDS[text.trim().toLowerCase()]
    if (value === undefined) {
      usage(
        `The value for ${path} must be true or false (on and off also work). Nothing was changed.`,
        undefined,
        exampleCommand(path, row),
      )
    }
    return value
  }
  if (kind === 'number') {
    const value = Number(text.trim())
    if (text.trim() === '' || !Number.isFinite(value)) {
      usage(
        `The value for ${path} must be a number${allowed}. Nothing was changed.`,
        undefined,
        exampleCommand(path, row),
      )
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
      `Missing the value for ${path}. Nothing was changed.`,
      'Give the new value after the key; settings get shows its type and allowed values, settings reset restores the default.',
      [commandLine('opencove', 'settings', 'get', path)],
    )
  }
  // A file ends with a newline; the value itself does not.
  const text = positional ?? String(option).replace(/\r?\n$/, '')
  return {
    key: path,
    value: options.json === true ? parseJson(text, path) : text,
    ...(options['dry-run'] === true ? { dryRun: true } : {}),
  }
}

const writeOutput = declaredOutput(
  [
    'changed',
    'key',
    'value',
    'previous',
    'effect',
    'effectNote',
    'revision',
    'alsoChanged',
    'warnings',
    'notes',
    'dryRun',
  ],
  { changed: true, key: 'uiFontSize', value: 20, previous: 18, effect: 'live', revision: 12 },
)

/** A setting's value in a sentence: JSON, on one line, cut where it gets long. */
function shownValue(value: unknown): string {
  const text = visibleText(JSON.stringify(value) ?? 'null')
  return text.length > 60 ? `${text.slice(0, 59)}…` : text
}

/** `would set uiFontSize to 20 (now 18)`; a value that is already set changes nothing. */
function setClause(result: unknown): string | undefined {
  const set = (result ?? {}) as Record<string, unknown>
  if (set.changed !== true || typeof set.key !== 'string') {
    return undefined
  }
  const now = set.previous === undefined ? '' : ` (now ${shownValue(set.previous)})`
  return `would set ${set.key} to ${shownValue(set.value)}${now}`
}

/** Above this many rows the table names the narrower reads. */
const SETTINGS_FOOTER_ROWS = 20

/** The table footer of a long settings list: the narrower reads, by words or by page. */
function settingsFooter(count: number): string | undefined {
  return count > SETTINGS_FOOTER_ROWS
    ? `${count} settings · narrower: opencove settings list agent, or --section canvas`
    : undefined
}

/** Said once in a long unfiltered settings list (JSON); the table footer names commands. */
const NARROW = 'Words search setting names and titles; --section reads one Settings page.'

export const settingsCommands = [
  defineCommand({
    path: ['settings', 'list'],
    summary: 'Find settings by what they do, with their value and what you may do',
    usage: '[<words>...] [options]',
    description:
      'Best match first for the words. access is about you: write, read (a notice says where a person can allow writes) or person (only a person may change it). settings get shows allowed values and when a change applies. Project and Worker settings are not listed.',
    connect: true,
    operation: 'settings.list',
    requireOperationDiscovery: true,
    positionals: searchWords,
    options: {
      search: {
        type: 'string',
        valueName: 'text',
        description: 'Same as the words',
      },
      section: {
        type: 'string',
        valueName: 'name',
        description:
          'Only this page: general, appearance, canvas, agent, plugins, terminal, quick-actions, worker, advanced, internal',
      },
      changed: { type: 'boolean', description: 'Only settings that differ from their default' },
    },
    buildInput: ({ options: o, positionals }) => {
      const search = [...positionals, ...(o.search !== undefined ? [String(o.search)] : [])]
      return {
        ...(search.length ? { search: search.join(' ') } : {}),
        ...(o.section !== undefined ? { section: o.section } : {}),
        ...(o.changed === true ? { changedOnly: true } : {}),
        // Rows are compact; projecting other fields asks the Worker for all of them.
        ...(o.fields !== undefined ? { detail: true } : {}),
      }
    },
    // What a reader needs first comes first: the notice, the count, how to narrow; rows last.
    async execute(ctx) {
      const { notice, total, settings, ...rest } = (await ctx.invoke(
        'settings.list',
        ctx.input,
      )) as { notice?: string; total?: number; settings?: unknown[] }
      const input = ctx.input as Record<string, unknown>
      const unfiltered = !input.search && !input.section && !input.changedOnly
      return {
        ...(notice !== undefined ? { notice } : {}),
        ...(total !== undefined ? { total } : {}),
        ...(unfiltered && (total ?? 0) > SETTINGS_FOOTER_ROWS ? { narrow: NARROW } : {}),
        ...rest,
        ...(settings !== undefined ? { settings } : {}),
      }
    },
    render: {
      listKey: 'settings',
      fields: settingFields,
      columns: ['key', 'value', 'access', 'title'],
      tableFooter: (_value, count) => settingsFooter(count),
      examples: [
        'opencove settings list font -o table',
        '{"revision":12,"total":1,"settings":[{"key":"uiFontSize","value":18,"access":"write"}]}',
      ],
    },
    examples: [
      'opencove settings list terminal font',
      'opencove settings list --section canvas -o table',
      'opencove settings list --changed',
    ],
  }),
  defineCommand({
    path: ['settings', 'get'],
    summary: 'Read one setting completely',
    description:
      'Value, default, allowed values, Settings page, access and effect (live, new-agents or new-terminals-and-agents). key.entry reads one entry of a map.',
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
    usage: '<key> (<value> | --value <text> | --value-file <path|->) [--json] [--dry-run]',
    description:
      'A value OpenCove would not keep as given is refused with the allowed values. Booleans take true/false or on/off; lists and maps take JSON and are replaced whole; one map entry is <key>.<entry>. effectNote says when a change that is not live applies.',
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
        description: 'The value, for text that starts with a dash',
      },
      'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
    },
    buildInput: settingValueInput,
    async execute(ctx) {
      const input = ctx.input as { key: string; value: unknown; dryRun?: true }
      const best = withClosestKey(ctx, 'set', input.key)
      if (ctx.options.json === true) {
        return invokeSettings(ctx, 'settings.set', input, best)
      }
      const row = (await invokeSettings(ctx, 'settings.get', { key: input.key }, best)) as Record<
        string,
        unknown
      >
      return invokeSettings(ctx, 'settings.set', {
        ...input,
        value: parseSettingValue(input.key, String(input.value), valueKind(row), row),
      })
    },
    render: writeOutput,
    dryRunClause: setClause,
    dryRunVerb: 'change',
    examples: [
      'opencove settings set uiFontSize 20',
      'opencove settings set canvasWheelBehavior pan --dry-run',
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
      return invokeSettings(
        ctx,
        'settings.reset',
        ctx.input,
        withClosestKey(ctx, 'reset', (ctx.input as { key: string }).key),
      )
    },
    render: writeOutput,
    examples: ['opencove settings reset uiFontSize'],
  }),
]
