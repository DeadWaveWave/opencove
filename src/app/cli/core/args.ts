import { editDistance } from './suggestions'
import { jsonErrorOffset } from './jsonLocation'
import { parseArgs, type ParseArgsConfig } from 'node:util'
import type { Command, OptionSpec } from './command'
import type { CliIo } from './io'
import { choiceMessage, CliError, usage } from './errors'
import { applySelfDefaults } from './selectors'
import { shellWord } from './shellWord'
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
    choices: ['json', 'table'],
    description:
      'Choose JSON (default; agent read/session final default to message text) or a supported table layout',
  },
  help: { type: 'boolean', description: 'Show help for this command or group' },
  version: { type: 'boolean', description: 'Print the CLI version' },
}
export function commandHelpHint(path: string[]) {
  return `Run "opencove${path.length ? ' ' + path.join(' ') : ''} --help" to see its options.`
}
export function suggest(value: string, choices: string[]): string {
  const prefixes = choices.filter(c => c.startsWith(value))
  const best =
    prefixes.length === 1
      ? prefixes[0]
      : [...choices].sort((a, b) => editDistance(value, a) - editDistance(value, b))[0]
  return best && (prefixes.length === 1 || editDistance(value, best) <= 2)
    ? `Did you mean ${best}?`
    : ''
}
export function parse(argv: string[], specs: Record<string, OptionSpec>, path: string[] = []) {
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
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') {
      for (const rest of argv.slice(i)) {
        push(rest, [rest])
      }
      break
    }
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
    if (spec?.type === 'boolean' && isBooleanWord(inline ?? (equals === -1 ? next : undefined))) {
      const value = inline ?? next
      push(`--${key}`, inline === undefined ? [arg, argv[++i]] : [arg])
      if (value === 'false') {
        negated.add(key!)
      }
      continue
    }
    if (key?.startsWith('no-') && inline === undefined && !option) {
      const base = key.slice(3)
      if (specs[base]?.type === 'boolean') {
        push(`--${base}`, [arg])
        negated.add(base)
        continue
      }
      if (isBooleanText(specs[base])) {
        push(`--${base}=false`, [arg])
        continue
      }
    }
    if (
      isBooleanText(spec) &&
      inline === undefined &&
      (next === undefined || next.startsWith('-'))
    ) {
      push(`--${key}=true`, [arg])
      continue
    }
    if (option?.type === 'string' && inline === undefined && next !== undefined) {
      push(`--${key}=${next}`, [arg, argv[++i]])
    } else {
      push(arg, [arg])
    }
  }
  try {
    const result = parseArgs({
      args: literalArgs,
      options,
      strict: true,
      allowPositionals: true,
      tokens: true,
    })
    const seen = new Set<string>()
    for (const token of result.tokens) {
      if (token.kind !== 'option') {
        continue
      }
      if (seen.has(token.name) && !specs[token.name]?.multiple) {
        usage(`Option --${token.name} may only be specified once.`, commandHelpHint(path))
      }
      seen.add(token.name)
    }
    for (const name of negated) {
      ;(result.values as Record<string, unknown>)[name] = false
    }
    return { ...result, origin }
  } catch (error) {
    if (error instanceof CliError) {
      throw error
    }
    const message = error instanceof Error ? error.message : String(error)
    const flag = /(--[\w-]+|-[a-zA-Z])/.exec(message)?.[1] ?? '--option'
    const hint = commandHelpHint(path)
    const context = `"opencove${path.length ? ' ' + path.join(' ') : ''}"`
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
      usage(
        `Unknown option ${flag} for ${context}.`,
        [
          suggest(
            flag,
            Object.keys(options).map(k => `--${k}`),
          ),
          hint,
        ]
          .filter(Boolean)
          .join(' '),
      )
    }
    if (message.includes('ambiguous')) {
      usage(
        `Option ${flag} needs an explicit value for ${context}.`,
        `Use ${flag}=-value${options[`${flag.slice(2)}-file`] ? ` or ${flag}-file <path|->` : ''}. ${hint}`,
      )
    }
    usage(`Invalid or missing value for option ${flag} for ${context}.`, hint)
  }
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
const durationKeys = new Set(['timeout', 'request-timeout'])
/**
 * A caller who writes the target as a positional ("node get Example") gets the exact command
 * with the target moved into the command's only required selector option.
 */
function strayTargetPositional(command: Command, parsed: ReturnType<typeof parse>) {
  const selectors = Object.entries(command.options ?? {}).filter(
    ([, spec]) => spec.required && spec.selector,
  )
  const positionals = parsed.tokens.filter(token => token.kind === 'positional')
  const stray = positionals.slice(command.path.length + (command.positionals?.length ?? 0))
  if (selectors.length !== 1 || stray.length !== 1) {
    return
  }
  const [key] = selectors[0]
  if (key in parsed.values) {
    return
  }
  const skipped = new Set(
    [...positionals.slice(0, command.path.length), ...stray].map(t => t.index),
  )
  const rest = parsed.origin.flatMap((tokens, index) => (skipped.has(index) ? [] : tokens))
  const name = `opencove ${command.path.join(' ')}`
  usage(
    `"${name}" takes its ${command.options![key].selector} as --${key}, not as a positional argument. Nothing was changed.`,
    commandHelpHint(command.path),
    [[name, `--${key}`, shellWord(stray[0].value), ...rest.map(shellWord)].join(' ')],
  )
}
export async function parseCommand(argv: string[], command: Command, io: CliIo) {
  const specs = { ...globals, ...command.options }
  const parsed = parse(argv, specs, command.path)
  const values: Record<string, unknown> = { ...parsed.values }
  if (!values.help) {
    strayTargetPositional(command, parsed)
  }
  if (!values.help) {
    applySelfDefaults(values, command, io.env)
  }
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
        usage(`Cannot use --${key} and --${key}-file together`, commandHelpHint(command.path))
      }
      try {
        // File variants are consumed in order; stdin is a single stream.
        values[key] = file === '-' ? await io.readStdinText() : await io.readTextFile(String(file))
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
        usage(`Unable to read --${key}-file: ${file}`)
      }
      delete values[`${key}-file`]
    }
    if (values[key] === undefined) {
      if (spec.required && !values.help) {
        usage(
          `Missing required option --${key} for "opencove ${command.path.join(' ')}".`,
          commandHelpHint(command.path),
        )
      }
      continue
    }
    if (!values.help) {
      for (const other of spec.conflicts ?? []) {
        if (values[other] !== undefined) {
          usage(`Cannot use --${key} and --${other} together`, commandHelpHint(command.path))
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
              positionals: parsed.positionals.slice(command.path.length),
            })
          : spec.choices
      if (choices && !choices.includes(String(value))) {
        usage(choiceMessage(`--${key}`, received, choices), commandHelpHint(command.path))
      }
      if (spec.type === 'number') {
        const duration = durationKeys.has(key)
          ? /^(\d+(?:\.\d+)?)(ms|s|m)$/.exec(String(value))
          : null
        const number = duration
          ? Number(duration[1]) * ({ ms: 1, s: 1000, m: 60000 }[duration[2]] ?? 1)
          : Number(value)
        if (!Number.isFinite(number)) {
          if (command.operation === 'agent.prompt' && key === 'timeout') {
            usage(
              'The delivery timeout must be a whole number of milliseconds from 1ms to 60s.',
              'For example, use --timeout 15s or --timeout 15000ms.',
            )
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
            commandHelpHint(command.path),
          )
        }
      }
      return value
    }
    values[key] = Array.isArray(values[key])
      ? (values[key] as unknown[]).map(convert)
      : convert(values[key])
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
  if (values['request-timeout'] !== undefined && Number(values['request-timeout']) <= 0) {
    usage('Request timeout must be positive')
  }
  if (values.timeout !== undefined && Number(values.timeout) <= 0) {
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
    !['space', 'space-name', 'worker', 'branch', 'path'].some(key => values[key] !== undefined)
  ) {
    usage(
      `Missing required option --space (or another target space option) for "opencove ${command.path.join(' ')}".`,
      command.operation === 'node.create'
        ? 'Choose a Space, or add --root-canvas to create outside every Space.'
        : commandHelpHint(command.path),
    )
  }
  const positionals = parsed.positionals.slice(command.path.length)
  if (
    !values.help &&
    (positionals.length > (command.positionals?.length ?? 0) ||
      command.positionals?.some((p, i) => p.required && positionals[i] === undefined))
  ) {
    usage(
      `Invalid positional arguments for "opencove ${command.path.join(' ')}".`,
      commandHelpHint(command.path),
    )
  }
  return { options: values, positionals, explicitOptions: new Set(Object.keys(parsed.values)) }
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
