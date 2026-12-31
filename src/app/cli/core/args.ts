import { callerWords } from './callerWords'
import {
  choiceCorrection,
  opencoveLine,
  correcting,
  correctionOf,
  withChoice,
} from './choiceCorrections'
import { jsonErrorOffset } from './jsonLocation'
import { isAbsolute, resolve } from 'node:path'
import { parseArgs, type ParseArgsConfig } from 'node:util'
import type { Command, OptionSpec } from './command'
import type { CliIo } from './io'
import { choiceMessage, CliError, usage } from './errors'
import { applySelfDefaults, spaceLocatorGiven } from './selectors'
import { extraWords, takePositionalTarget, targetAliases } from './positionalTarget'
import { shellWord } from './shellWord'
import { unknownOptionError } from './optionGuesses'
import { readsAsOption } from './wordEdits'
import { validateRenderOptions } from './render'
import {
  checkWaitBudget,
  durationMs,
  notADuration,
  REQUEST_TIMEOUT_RANGE,
  WAIT_BUDGET_RANGE,
  waitBudgetGiven,
} from './waitBudget'
export const globals: Record<string, OptionSpec> = {
  endpoint: {
    type: 'string',
    valueName: 'url',
    description: 'Connect to this Control Surface URL',
  },
  token: { type: 'string', valueName: 'token', description: 'Authenticate with this bearer token' },
  'user-data': { type: 'string', valueName: 'dir', description: 'Use this profile directory' },
  timeout: {
    type: 'number',
    valueName: 'ms',
    description:
      'Earlier spelling of --request-timeout; commands that wait define their own --timeout wait budget',
  },
  'request-timeout': {
    type: 'number',
    valueName: 'duration',
    description: 'Set the request timeout, e.g. 30s, 2m or 20000 (milliseconds; default: 20000)',
  },
  pretty: { type: 'boolean', description: 'Indent JSON output for readability' },
  limit: {
    type: 'number',
    valueName: 'n',
    description:
      'Limit output lists to n items (0 means all); cut object lists add truncated totals, bare arrays write one stderr notice',
  },
  fields: {
    type: 'string',
    valueName: 'a,b,...',
    description:
      'Select item-relative fields; preserve envelopes and accept item-key prefixes. api call queries also accept raw output paths',
  },
  output: {
    type: 'string',
    choices: ['json', 'table', 'text'],
    description:
      'JSON (default; agent read prints its text), a table, or the text alone, where the command has one',
  },
  json: {
    type: 'boolean',
    description: 'Same as -o json; a command with its own --json option keeps its meaning',
  },
  help: { type: 'boolean', description: 'Show help for this command or group' },
  version: { type: 'boolean', description: 'Print the CLI version' },
}
/** Usage errors name the command's help as a `next` command, never inside the hint. */
const HELP_HINT = 'The next command lists its options.'
export function commandHelpNext(path: readonly string[]): string[] {
  return [`opencove${path.length ? ' ' + path.join(' ') : ''} --help`]
}
/** A negative number is a value, never a flag ("plugin prefs set p k -5"). */
const negativeNumber = /^-\d+(?:\.\d+)?$/
/** Marks a negative number for parseArgs, which would read it as a short option. */
const valueMark = '\u0000'

/**
 * The caller's words as node's parseArgs takes them: every option value joined to its option, so
 * a value keeps its leading dashes, and every boolean spelling reduced to the flag. `origin`
 * holds the caller's own tokens behind each literal argument, `negated` the booleans turned off.
 */
function literalWords(
  argv: readonly string[],
  specs: Record<string, OptionSpec>,
  command?: Command,
) {
  // A command's own --json before a positional value keeps "true"/"false" as that value.
  const literalBooleans = new Set(
    command?.options?.json?.type === 'boolean' && command.positionals?.length ? ['json'] : [],
  )
  const options: NonNullable<ParseArgsConfig['options']> = {}
  for (const [key, spec] of Object.entries(specs)) {
    options[key] = {
      type: spec.type === 'boolean' ? 'boolean' : 'string',
      multiple: spec.multiple ?? false,
      ...(spec.short
        ? { short: spec.short }
        : key === 'help'
          ? { short: 'h' }
          : key === 'output'
            ? { short: 'o' }
            : {}),
    }
    if (spec.fileVariant) {
      options[`${key}-file`] = { type: 'string' }
    }
  }
  // Required option arguments are literal, including leading dashes. Keep strict
  // validation for actual flags and stop normalization at positional delimiters.
  // Every boolean accepts --flag, --no-flag and the earlier --flag true|false spelling;
  // string options declared as true|false accept the same three forms.
  const literalArgs: string[] = []
  /** The caller's own tokens behind each literal argument, for commands echoed in errors. */
  const origin: string[][] = []
  const negated = new Set<string>()
  const push = (literal: string, from: string[]) => {
    literalArgs.push(literal)
    origin.push(from)
  }
  const aliases = command ? targetAliases(command) : new Map<string, string>()
  for (let i = 0; i < argv.length; i++) {
    const given = argv[i]
    if (given === '--') {
      for (const rest of argv.slice(i)) {
        push(rest, [rest])
      }
      break
    }
    // "task done --task Progress": the kind's own name for the target option.
    const alias = /^--([^=]+)/.exec(given)?.[1]
    const arg =
      alias !== undefined && aliases.has(alias)
        ? `--${aliases.get(alias)}${given.slice(2 + alias.length)}`
        : given
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1
    const inline = equals === -1 ? undefined : arg.slice(equals + 1)
    const key = arg.startsWith('--')
      ? arg.slice(2, equals === -1 ? undefined : equals)
      : arg === '-o'
        ? 'output'
        : undefined
    const spec = key === undefined ? undefined : specs[key]
    const option = key === undefined ? undefined : options[key]
    const next = argv[i + 1]
    if (negativeNumber.test(arg)) {
      push(valueMark + arg, [given])
      continue
    }
    if (
      spec?.type === 'boolean' &&
      isBooleanWord(inline ?? (equals === -1 && !literalBooleans.has(key!) ? next : undefined))
    ) {
      const value = inline ?? next
      push(`--${key}`, inline === undefined ? [given, argv[++i]] : [given])
      if (value === 'false') {
        negated.add(key!)
      }
      continue
    }
    if (key?.startsWith('no-') && inline === undefined && !option) {
      const base = key.slice(3)
      if (specs[base]?.type === 'boolean') {
        push(`--${base}`, [given])
        negated.add(base)
        continue
      }
      if (isBooleanText(specs[base])) {
        push(`--${base}=false`, [given])
        continue
      }
    }
    if (
      isBooleanText(spec) &&
      inline === undefined &&
      (next === undefined || next.startsWith('-'))
    ) {
      push(`--${key}=true`, [given])
      continue
    }
    if (option?.type === 'string' && inline === undefined && next !== undefined) {
      push(`--${key}=${next}`, [given, argv[++i]])
    } else {
      push(arg, [given])
    }
  }
  return { literalArgs, origin, negated, options, aliases }
}

/**
 * The caller's words as a command can be rebuilt from them word by word. An option value that
 * would read as an option on its own is joined to its option, the way the parser reads it:
 * `--title --dry-run` is the title "--dry-run", written `--title=--dry-run`. Every other word
 * stays as typed. Before the `--` separator, a word of the result that starts with `--` is
 * therefore always an option, so adding, dropping or reading a flag never touches a value.
 */
export function canonicalWords(
  argv: readonly string[],
  specs: Record<string, OptionSpec>,
  command?: Command,
): string[] {
  const { literalArgs, origin } = literalWords(argv, specs, command)
  return origin.flatMap((from, index) =>
    from.length === 2 &&
    from[0].startsWith('--') &&
    literalArgs[index].includes('=') &&
    readsAsOption(from[1])
      ? [`${from[0]}=${from[1]}`]
      : from,
  )
}

export function parse(
  argv: string[],
  specs: Record<string, OptionSpec>,
  path: string[] = [],
  command?: Command,
  env: CliIo['env'] = {},
) {
  const { literalArgs, origin, negated, options, aliases } = literalWords(argv, specs, command)
  try {
    const result = parseArgs({
      args: literalArgs,
      options,
      strict: true,
      allowPositionals: true,
      tokens: true,
    })
    const multiple = new Set(Object.keys(specs).filter(key => specs[key].multiple))
    const twice = oneTargetTwice(result, origin, aliases, path, multiple)
    const seen = new Set<string>()
    for (const token of result.tokens) {
      if (token.kind !== 'option') {
        continue
      }
      if (seen.has(token.name) && !specs[token.name]?.multiple && !twice.has(token.name)) {
        // Named as the caller spelled it ("--task" on "task done").
        const spelled = /^--([^=]+)/.exec(origin[token.index]?.[0] ?? '')?.[1] ?? token.name
        usage(`Option --${spelled} may only be specified once.`, HELP_HINT, commandHelpNext(path))
      }
      seen.add(token.name)
    }
    for (const name of negated) {
      ;(result.values as Record<string, unknown>)[name] = false
    }
    const unmark = (value: string) => (value.startsWith(valueMark) ? value.slice(1) : value)
    for (const token of result.tokens) {
      if (token.kind === 'positional') {
        token.value = unmark(token.value)
      }
    }
    return { ...result, positionals: result.positionals.map(unmark), origin }
  } catch (error) {
    if (error instanceof CliError) {
      throw error
    }
    const message = error instanceof Error ? error.message : String(error)
    const flag = /(--[\w-]+|-[a-zA-Z])/.exec(message)?.[1] ?? '--option'
    const hint = HELP_HINT
    const helpNext = commandHelpNext(path)
    const context = `"opencove${path.length ? ' ' + path.join(' ') : ''}"`
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
      const offered = Object.keys(options).filter(name => !specs[name]?.retired)
      unknownOptionError(flag, callerWords(argv), offered, path, command, env)
    }
    if (message.includes('ambiguous')) {
      usage(
        `Option ${flag} needs an explicit value for ${context}.`,
        `Use ${flag}=-value${options[`${flag.slice(2)}-file`] ? ` or ${flag}-file <path|->` : ''}. ${hint}`,
        helpNext,
      )
    }
    usage(`Invalid or missing value for option ${flag} for ${context}.`, hint, helpNext)
  }
}
/**
 * The target given under both of its names ("--task Progress --node Progress"): the same value
 * runs once; different values are refused, naming both. Returns the options read that way.
 */
function oneTargetTwice(
  result: {
    values: Record<string, unknown>
    tokens: NonNullable<ReturnType<typeof parseArgs>['tokens']>
  },
  origin: readonly (readonly string[])[],
  aliases: ReadonlyMap<string, string>,
  path: readonly string[],
  multiple: ReadonlySet<string>,
): Set<string> {
  const twice = new Set<string>()
  for (const target of new Set(aliases.values())) {
    const bySpelling = new Map<string, { values: string[]; at: number[] }>()
    for (const token of result.tokens) {
      if (token.kind === 'option' && token.name === target) {
        const spelled = /^--([^=]+)/.exec(origin[token.index][0])![1]
        const entry = bySpelling.get(spelled) ?? { values: [], at: [] }
        entry.values.push(String(token.value))
        entry.at.push(token.index)
        bySpelling.set(spelled, entry)
      }
    }
    const distinct = new Set([...bySpelling.values()].flatMap(entry => entry.values))
    const sets = [...bySpelling.values()].map(entry => [...new Set(entry.values)].sort().join('\0'))
    const same = distinct.size === 1 || (multiple.has(target) && sets.every(set => set === sets[0]))
    if (bySpelling.size < 2) {
      // One spelling: a repeat is the ordinary "only once" check (or a multiple option's list).
      continue
    }
    if (!same) {
      const names = [...bySpelling.keys()].map(name => `--${name}`)
      const next = [...bySpelling.keys()].map(keep => {
        // Keep one spelling, each of its values once.
        const seenValues = new Set<string>()
        const drop = new Set(
          [...bySpelling].flatMap(([name, entry]) =>
            entry.at.filter((_, i) => {
              if (name !== keep || seenValues.has(entry.values[i])) {
                return true
              }
              seenValues.add(entry.values[i])
              return false
            }),
          ),
        )
        const words = callerWords(origin.filter((_, index) => !drop.has(index)).flat())
        return ['opencove', ...words.map(shellWord)].join(' ')
      })
      usage(
        `${names.join(' and ')} both name the target of "opencove ${path.join(' ')}" but differ: ${[...distinct].join(', ')}. Nothing was changed.`,
        'Name the target once; each next command keeps one of them.',
        next,
      )
    }
    const value = result.values[target]
    if (Array.isArray(value)) {
      result.values[target] = [...new Set(value)]
    }
    twice.add(target)
  }
  return twice
}
function isBooleanWord(value: string | undefined): boolean {
  return value === 'true' || value === 'false'
}
function isBooleanText(spec: OptionSpec | undefined): boolean {
  return (
    spec?.type === 'string' &&
    !spec.multiple &&
    (spec.valueName === 'true|false' ||
      (Array.isArray(spec.choices) &&
        spec.choices.length === 2 &&
        spec.choices.includes('true') &&
        spec.choices.includes('false')))
  )
}
// Consume option values as indivisible tokens before identifying the command path.
export function commandWords(argv: string[], specs: Record<string, OptionSpec>): string[] {
  const words: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') {
      words.push(...argv.slice(i + 1))
      break
    }
    if (!arg.startsWith('-')) {
      words.push(arg)
      continue
    }
    const key = arg.slice(2).split('=')[0]
    const spec = specs[key] ?? (arg === '-o' ? globals.output : undefined)
    if (
      !arg.includes('=') &&
      ((spec && spec.type !== 'boolean') ||
        key.endsWith('-file') ||
        (spec?.type === 'boolean' && isBooleanWord(argv[i + 1])))
    ) {
      i++
    }
  }
  return words
}
const UNREADABLE: Record<string, string> = {
  ENOENT: 'no such file',
  EISDIR: 'it is a directory',
  EACCES: 'permission denied',
}
/**
 * The refusal for a value file that could not be read: the path as it was read (a relative one
 * resolves against the directory the command runs in, which is where callers go wrong) and the
 * reason when the system gave one.
 */
function unreadableFile(key: string, file: string, error: unknown): [string, string?] {
  const code =
    error instanceof Error && 'code' in error ? String((error as { code?: unknown }).code) : ''
  const why = Object.hasOwn(UNREADABLE, code) ? UNREADABLE[code] : undefined
  const relative = file !== '-' && !isAbsolute(file)
  const read = relative ? resolve(file) : undefined
  const detail =
    why && read ? ` (${why}: ${read})` : why ? ` (${why})` : read ? ` (read as ${read})` : ''
  return [
    `Unable to read --${key}-file: ${file}${detail}. Nothing was changed.`,
    relative ? 'A relative path is read from the directory the command runs in.' : undefined,
  ]
}
const durationKeys = new Set(['timeout', 'request-timeout'])
/** How many corrections one line may fold; each round parses the line once. */
const CORRECTION_ROUNDS = 8
/**
 * Parse the caller's command. A refusal that offers a corrected command has that command parsed
 * again (nothing runs, nothing is sent), and each further correction the CLI knows is folded in,
 * so the one `next` runs as written: "--status wip --label red" gets "--status doing --color red".
 */
export async function parseCommand(argv: string[], command: Command, io: CliIo) {
  try {
    return await parseCommandOnce(argv, command, io)
  } catch (error) {
    const first = correctionOf(error)
    if (!first || !(error instanceof CliError)) {
      throw error
    }
    const notes = [first.note]
    let words = first.words
    // Each corrected line is tried once: the same mistake twice in a line is two corrections
    // with one note, and a correction that changes nothing ends the folding.
    const tried = new Set([JSON.stringify(words)])
    // The refusal of the last corrected command, when it does not parse.
    let failure: unknown
    for (let round = 0; round < CORRECTION_ROUNDS; round++) {
      try {
        // A correction round reads no stdin and no file: it only checks that the words parse.
        const args = await parseCommandOnce([...words], command, io, false)
        if (command.render && !command.rawQueryFields) {
          validateRenderOptions(args.options, command.selectRender?.(args) ?? command.render, words)
        }
        failure = undefined
        break
      } catch (further) {
        failure = further
        const correction = correctionOf(further)
        const line = correction && JSON.stringify(correction.words)
        if (!correction || !line) {
          break
        }
        if (tried.has(line) || round === CORRECTION_ROUNDS - 1) {
          // Its corrected command was refused before, or will not be checked: none is printed.
          if (further instanceof CliError) {
            further.next = commandHelpNext(command.path)
          }
          break
        }
        tried.add(line)
        if (!notes.includes(correction.note)) {
          notes.push(correction.note)
        }
        words = correction.words
      }
    }
    if (failure) {
      // A next holds a command that parses: answer with that command's own refusal, and keep
      // the corrections already made in its words.
      if (failure instanceof CliError) {
        const corrected = notes.map(note => note.replace(/\.$/, '')).join('; ')
        failure.hint = `After the corrections already made (${corrected}), this is what still stops your command.${failure.hint ? ` ${failure.hint}` : ''}`
      }
      throw failure
    }
    if (words === first.words) {
      throw error
    }
    const all = notes.join('; ')
    usage(
      error.message.includes(first.note)
        ? error.message.replace(first.note, all)
        : `${error.message} Corrected: ${all}.`,
      'The next command is yours with these corrections.',
      [opencoveLine(words)],
    )
  }
}

async function parseCommandOnce(argv: string[], command: Command, io: CliIo, read = true) {
  const specs = { ...globals, ...command.options }
  const parsed = parse(argv, specs, command.path, command, io.env)
  const values: Record<string, unknown> = { ...parsed.values }
  if (!command.options?.json && values.json !== undefined) {
    // Global --json is -o json, unless the command declares a --json of its own.
    if (values.json && values.output !== undefined && values.output !== 'json') {
      usage(
        `Use --json or -o ${String(values.output)}, not both.`,
        HELP_HINT,
        commandHelpNext(command.path),
      )
    }
    // -q prints only the ID, which is what the caller wants beside --json.
    if (values.json && !values.quiet) {
      values.output = 'json'
    }
    delete values.json
  }
  // "node get Progress" is "node get --node Progress"; the word counts as an explicit option.
  const taken = values.help ? undefined : takePositionalTarget(command, parsed, values)
  const positionals =
    taken?.slots ?? parsed.positionals.slice(command.path.length + (taken?.words ?? 0))
  if (!values.help && !taken?.slots && positionals.length > (command.positionals?.length ?? 0)) {
    // Words nothing reads are named, never dropped silently, before any other complaint.
    extraWords(command, parsed, taken?.words ?? 0)
  }
  if (!values.help) {
    applySelfDefaults(values, command, io.env)
  }
  const typed = commandWords(argv, specs)
  // The caller's whole command: its words start with the command's path.
  const wholeLine =
    command.path.length > 0 && command.path.every((word, index) => typed[index] === word)
  // run() first parses the global options alone, for a command it has resolved: no word at all.
  // What that pass cannot answer with the caller's command is left to the command's own parse.
  const globalPass = command.path.length > 0 && typed.length === 0
  const deferred = new Set<string>()
  const unread = new Set<string>()
  for (const [key, spec] of Object.entries(specs)) {
    const file = values[`${key}-file`]
    if (file !== undefined && values.help) {
      delete values[`${key}-file`]
      continue
    }
    if (file !== undefined) {
      if (values[key] !== undefined) {
        if (command.operation === 'agent.prompt' && key === 'text') {
          usage('Use either --text or --text-file, not both.', 'Remove one of the two options.')
        }
        usage(
          `Cannot use --${key} and --${key}-file together`,
          HELP_HINT,
          commandHelpNext(command.path),
        )
      }
      try {
        // File variants are consumed in order; stdin is a single stream.
        if (!read) {
          unread.add(key)
        }
        values[key] = !read
          ? ''
          : file === '-'
            ? await io.readStdinText()
            : await io.readTextFile(String(file))
      } catch (error) {
        if (error instanceof CliError && error.exitCode === 130) {
          throw error
        }
        if (command.operation === 'agent.prompt' && key === 'text') {
          usage(
            `Could not read prompt text from ${file}. Nothing was sent.`,
            'Check that the file exists and is readable, or use --text-file - for stdin.',
          )
        }
        usage(...unreadableFile(key, String(file), error))
      }
      delete values[`${key}-file`]
    }
    if (values[key] === undefined) {
      if (spec.required && !values.help) {
        usage(
          `Missing required option --${key} for "opencove ${command.path.join(' ')}".`,
          HELP_HINT,
          commandHelpNext(command.path),
        )
      }
      continue
    }
    if (!values.help) {
      for (const other of spec.conflicts ?? []) {
        if (values[other] !== undefined) {
          usage(
            `Cannot use --${key} and --${other} together`,
            HELP_HINT,
            commandHelpNext(command.path),
          )
        }
      }
    }
    const convert = (value: unknown) => {
      const received = value
      if (spec.type === 'string' && spec.normalize) {
        value = spec.normalize(String(value))
      }
      const choices =
        typeof spec.choices === 'function'
          ? spec.choices({
              options: values,
              positionals,
            })
          : spec.choices
      if (choices && !choices.includes(String(value))) {
        const meant = choiceCorrection(String(received), choices)
        // The root pass (global options alone) has no command to repeat.
        const next =
          meant && command.path.length
            ? withChoice(callerWords(argv), key, String(received), meant)
            : undefined
        if (meant && next) {
          const note = `"${String(received)}" is "${meant}"`
          correcting({ words: next, note }, () =>
            usage(
              `${choiceMessage(`--${key}`, received, choices)}. ${note}. Nothing was changed.`,
              'The next command is yours with that value.',
              [opencoveLine(next)],
            ),
          )
        }
        usage(
          choiceMessage(`--${key}`, received, choices),
          HELP_HINT,
          commandHelpNext(command.path),
        )
      }
      if (spec.type === 'number') {
        const number = durationKeys.has(key) ? durationMs(String(value)) : Number(value)
        if (!Number.isFinite(number)) {
          if (globalPass && durationKeys.has(key)) {
            // The command's own parse refuses this value and can offer the caller's command.
            deferred.add(key)
            return undefined
          }
          if (command.operation === 'agent.prompt' && key === 'timeout') {
            usage(
              'The delivery timeout must be a whole number of milliseconds from 1ms to 60s.',
              'For example, use --timeout 15s or --timeout 15000ms.',
            )
          }
          if (durationKeys.has(key)) {
            // A range is known for a wait budget and for the request timeout; a command that
            // checks a range of its own later gets no corrected command.
            const range =
              key === 'request-timeout' || !command.options?.timeout
                ? REQUEST_TIMEOUT_RANGE
                : waitBudgetGiven(command.path, parsed.values)
                  ? WAIT_BUDGET_RANGE
                  : undefined
            notADuration(wholeLine ? argv : [], key, String(received), range)
          }
          usage(`Invalid number for --${key}`)
        }
        return number
      }
      if (spec.type === 'json') {
        try {
          return JSON.parse(String(value))
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          const source = String(value)
          const position = Number(/position (\d+)/.exec(reason)?.[1] ?? jsonErrorOffset(source))
          const before = source.slice(0, position).split('\n')
          const location = /line (\d+) column (\d+)/.exec(reason)
          usage(
            `Invalid JSON for --${key} at line ${location?.[1] ?? before.length}, column ${location?.[2] ?? before.at(-1)!.length + 1}: ${reason.replace(/(?: in JSON)? at position \d+(?: \(line \d+ column \d+\))?$| \(line \d+ column \d+\)$/, '')}`,
            HELP_HINT,
            commandHelpNext(command.path),
          )
        }
      }
      return value
    }
    // A correction round did not read the file: there is no value to convert or check yet.
    if (unread.has(key)) {
      continue
    }
    values[key] = Array.isArray(values[key])
      ? (values[key] as unknown[]).map(convert)
      : convert(values[key])
  }
  for (const key of deferred) {
    delete values[key]
  }
  if (
    values.limit !== undefined &&
    (!Number.isSafeInteger(values.limit) || Number(values.limit) < 0)
  ) {
    usage('--limit must be a non-negative safe integer')
  }
  if (!command.options?.timeout && values.timeout !== undefined) {
    // Without a wait budget of its own, --timeout is the earlier spelling of --request-timeout.
    if (values['request-timeout'] !== undefined) {
      usage(
        'Use --request-timeout or --timeout, not both: on this command both set the request timeout.',
        'Keep --request-timeout.',
      )
    }
    values['request-timeout'] = values.timeout
  } else if (!command.options?.timeout && values['request-timeout'] !== undefined) {
    values.timeout = values['request-timeout']
  }
  if (wholeLine) {
    checkWaitBudget(argv, command.path, values, parsed.values.timeout)
  }
  if (values['request-timeout'] !== undefined && Number(values['request-timeout']) <= 0) {
    usage('Request timeout must be positive')
  }
  // The pass over the global options alone leaves the timeout to the command's own parse.
  if (values.timeout !== undefined && Number(values.timeout) <= 0 && !globalPass) {
    if (command.operation === 'agent.prompt') {
      usage(
        'The delivery timeout must be a whole number of milliseconds from 1ms to 60s.',
        'For example, use --timeout 15s or --timeout 15000ms.',
      )
    }
    if (command.path.join(' ') === 'agent wait') {
      usage('Wait timeout minimum is 250ms.')
    }
    usage('Timeout must be positive')
  }
  if (
    !values.help &&
    command.operation === 'node.create' &&
    values['root-canvas'] &&
    values.near === undefined &&
    values.project === undefined &&
    io.env.OPENCOVE_ENV !== '1'
  ) {
    usage('--root-canvas needs a project outside OpenCove: add --project <id>')
  }
  if (
    !values.help &&
    !values['root-canvas'] &&
    command.targetSpace === 'required' &&
    !(command.operation === 'node.create' && values.near !== undefined) &&
    !spaceLocatorGiven(values, command)
  ) {
    usage(
      `Missing required option --space (or another target space option) for "opencove ${command.path.join(' ')}".`,
      command.operation === 'node.create'
        ? 'Choose a Space (the next command lists them), or add --root-canvas to create outside every Space.'
        : HELP_HINT,
      command.operation === 'node.create'
        ? [
            `opencove space list${typeof values.project === 'string' ? ` --project ${shellWord(values.project)}` : ''}`,
          ]
        : commandHelpNext(command.path),
    )
  }
  if (
    !values.help &&
    (positionals.length > (command.positionals?.length ?? 0) ||
      command.positionals?.some((p, i) => p.required && positionals[i] === undefined))
  ) {
    usage(
      `Invalid positional arguments for "opencove ${command.path.join(' ')}".`,
      HELP_HINT,
      commandHelpNext(command.path),
    )
  }
  return {
    options: values,
    positionals,
    explicitOptions: new Set([...Object.keys(parsed.values), ...(taken?.options ?? [])]),
  }
}

export function globalArgv(argv: string[], specs: Record<string, OptionSpec>): string[] {
  const result: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') {
      break
    }
    if (!arg.startsWith('-')) {
      continue
    }
    const key = arg === '-o' ? 'output' : arg === '-h' ? 'help' : arg.slice(2).split('=')[0]
    const spec = specs[key]
    if (globals[key]) {
      result.push(arg)
    }
    if (!arg.includes('=') && ((spec && spec.type !== 'boolean') || key.endsWith('-file'))) {
      i++
      if (globals[key] && argv[i] !== undefined) {
        result.push(argv[i])
      }
    }
  }
  return result
}
