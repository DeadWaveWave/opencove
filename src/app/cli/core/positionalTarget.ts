import { callerWords } from './callerWords'
import type { Command, OptionSpec } from './command'
import { usage } from './errors'
import { shellWord } from './shellWord'
import { commandWrites } from './commandWrites'

/** What the parser hands over: parseArgs tokens indexed into the caller's own words. */
interface ParsedTokens {
  values: Record<string, unknown>
  tokens: readonly (
    | { kind: 'positional'; index: number; value: string }
    | { kind: 'option'; index: number; name: string; value?: string }
    | { kind: 'option-terminator'; index: number }
  )[]
  origin: readonly (readonly string[])[]
}
type Positional = Extract<ParsedTokens['tokens'][number], { kind: 'positional' }>

const REWRITE_HINT = 'The next command is yours with the target written as an option.'

/**
 * The selector option that names what this command acts on: the command's only required
 * selector (one that defaults to the caller only when it is the command's own noun, like
 * "space get"), or, without a single one, the selector named after the noun ("node delete"),
 * else --node when the command declares it ("agent stop", "terminal stop").
 */
export function targetOption(command: Command): string | undefined {
  const selectors = Object.entries(command.options ?? {}).filter(([, spec]) => spec.selector)
  const required = selectors.filter(
    ([key, spec]) => spec.required && (!spec.defaultSelf || key === command.path[0]),
  )
  if (required.length === 1) {
    return required[0][0]
  }
  return (
    selectors.find(([key]) => key === command.path[0])?.[0] ??
    selectors.find(([key]) => key === 'node')?.[0]
  )
}

/** Nouns that name one node kind: their commands act on a node of that kind. */
const KIND_NOUNS: ReadonlySet<string> = new Set(['task', 'note', 'agent', 'terminal', 'website'])

/**
 * Undeclared option names that mean the target option on this command, keyed by spelling. On a
 * kind noun, --node and --<noun> both name the node it acts on ("task done --task Progress",
 * "task run --node Progress"); a declared option always keeps its own meaning.
 */
export function targetAliases(command: Command): ReadonlyMap<string, string> {
  const noun = command.path[0]
  const target = KIND_NOUNS.has(noun) ? targetOption(command) : undefined
  if (target === undefined) {
    return new Map()
  }
  return new Map(
    ['node', noun]
      .filter(name => name !== target && !command.options?.[name])
      .map(name => [name, target]),
  )
}

/**
 * The selector option a bare word names on this command, as in "opencove node get Progress":
 * its target option. Commands with positional slots of their own have none.
 */
export function primaryTarget(command: Command): string | undefined {
  return command.positionals?.length ? undefined : targetOption(command)
}

function line(parsed: ParsedTokens, replace: Map<number, string[]>) {
  const words = callerWords(parsed.origin.flatMap((tokens, index) => replace.get(index) ?? tokens))
  return ['opencove', ...words.map(shellWord)].join(' ')
}

/** Option names whose value is free text even without a file variant. */
const TEXT_NAMES: ReadonlySet<string> = new Set(['title', 'name', 'url', 'query', 'command'])

/** A single free-text value: one that may hold spaces and is not picked from a fixed list. */
function isFreeText(key: string, spec: OptionSpec): boolean {
  return (
    spec.type === 'string' &&
    !spec.multiple &&
    !spec.choices &&
    !spec.selector &&
    (spec.fileVariant === true || TEXT_NAMES.has(key))
  )
}

/** The option, or its file variant, was written by the caller. */
function given(parsed: ParsedTokens, key: string): boolean {
  return key in parsed.values || `${key}-file` in parsed.values
}

/** Words after the command path, in order. */
function freeWords(command: Command, parsed: ParsedTokens): Positional[] {
  return parsed.tokens
    .filter((token): token is Positional => token.kind === 'positional')
    .slice(command.path.length)
}

/**
 * Words that directly follow the value of a free-text or name option ("--title README reader")
 * where the command has no slot for them: refused with the quoted command, never guessed. A
 * value from a fixed list, an ID or a number cannot have lost a word.
 */
function unquotedValue(command: Command, parsed: ParsedTokens, target: string | undefined) {
  const words = freeWords(command, parsed)
  const stray = target ? words : words.slice(command.positionals?.length ?? 0)
  if (!stray.length) {
    return
  }
  const at = parsed.tokens.indexOf(stray[0])
  const option = parsed.tokens[at - 1]
  const spec = option?.kind === 'option' ? command.options?.[option.name] : undefined
  if (
    option?.kind !== 'option' ||
    option.value === undefined ||
    !spec ||
    !(isFreeText(option.name, spec) || (spec.selector && !spec.multiple)) ||
    stray.some((word, i) => parsed.tokens[at + i] !== word)
  ) {
    return
  }
  const name = `opencove ${command.path.join(' ')}`
  const joined = [option.value, ...stray.map(word => word.value)].join(' ')
  const drop = new Map(stray.map(word => [word.index, []]))
  const next = [line(parsed, new Map([...drop, [option.index, [`--${option.name}`, joined]]]))]
  if (target && stray.length === 1) {
    const replace = new Map<number, string[]>(drop)
    const path = parsed.tokens.filter(t => t.kind === 'positional')[command.path.length - 1]
    replace.set(path.index, [...parsed.origin[path.index], `--${target}`, stray[0].value])
    next.push(line(parsed, replace))
  }
  const quoted = stray.map(word => word.value).join(' ')
  usage(
    `Unexpected word${stray.length > 1 ? 's' : ''} ${JSON.stringify(quoted)} after --${option.name} ${option.value} for "${name}": values with spaces need quotes. Nothing was changed.`,
    `Quote the whole value, for example --${option.name} ${shellWord(joined)}.`,
    next,
  )
}

/** What the bare words became. */
export interface TakenWords {
  /** The options the words filled; they count as written by the caller. */
  options: string[]
  /** How many leading free words that used; the rest fill the command's own slots. */
  words: number
}

/**
 * Applies the bare-word shorthand to parsed values: the first word is the target, and a second
 * one is the content where the command leaves no doubt what it is ("agent prompt Helper <text>",
 * "note append Progress <text>"). Returns what the words became; without it the caller reports
 * the words as before.
 */
export function takePositionalTarget(
  command: Command,
  parsed: ParsedTokens,
  values: Record<string, unknown>,
): TakenWords | undefined {
  const key = primaryTarget(command)
  const words = freeWords(command, parsed)
  const target =
    key === undefined ? targetFirst(command, parsed, words) : key in parsed.values ? undefined : key
  unquotedValue(command, parsed, target)
  if (key === undefined) {
    if (target === undefined) {
      return undefined
    }
    if (!command.positionals?.length) {
      // "mount list Sample": the word may be the Space or project, or a name; never guessed.
      const replace = new Map<number, string[]>([[words[0].index, []]])
      const path = parsed.tokens.filter(t => t.kind === 'positional')[command.path.length - 1]
      replace.set(path.index, [...parsed.origin[path.index], `--${target}`, words[0].value])
      usage(
        `"opencove ${command.path.join(' ')}" takes its ${command.options![target].selector} as --${target}, not as a positional argument. Nothing was changed.`,
        REWRITE_HINT,
        [line(parsed, replace)],
      )
    }
    values[target] = words[0].value
    return { options: [target], words: 1 }
  }
  const afterOption = words.length
    ? parsed.tokens[parsed.tokens.indexOf(words[0]) - 1]?.kind === 'option'
    : false
  if (!target && words.length === 1 && !afterOption && !command.options?.to) {
    // "node get note-x --node note-x": the target twice. The same value runs; two differ.
    const stated = [parsed.values[key]].flat().map(String)
    if (stated.length === 1 && stated[0] === words[0].value) {
      return { options: [key], words: 1 }
    }
    if (stated.length === 1 && !command.options![key].multiple) {
      oneTarget(command, parsed, key, [...stated, words[0].value], words)
    }
  }
  if (!target || !words.length) {
    return undefined
  }
  const spec = command.options![target]
  const destination = command.options?.to
  if (destination && words.length === 2 && !('to' in parsed.values)) {
    // "node move Progress Review" (the mv habit): read it, but never move on a guess.
    const replace = new Map<number, string[]>([
      [words[0].index, [`--${target}`, words[0].value, '--to', words[1].value]],
      [words[1].index, []],
    ])
    usage(
      `"opencove ${command.path.join(' ')}" takes the ${spec.selector} to move as --${target} and the destination as --to, not as positional arguments. Nothing was changed.`,
      REWRITE_HINT,
      [line(parsed, replace)],
    )
  }
  if (words.length === 2 && !spec.multiple && !destination) {
    const value = requiredValue(command, parsed)
    if (value !== undefined) {
      values[target] = words[0].value
      values[value] = words[1].value
      return { options: [target, value], words: 2 }
    }
    secondWord(command, parsed, target, words)
  }
  if (words.length > 1 && (!spec.multiple || destination)) {
    oneTarget(
      command,
      parsed,
      target,
      words.map(word => word.value),
      words,
    )
  }
  values[target] = spec.multiple ? words.map(word => word.value) : words[0].value
  return { options: [target], words: words.length }
}

/**
 * A command without a bare-word target of its own and with one required selector, where the
 * caller wrote one word more than the slots take: the first free word is the target. With
 * slots ("agent prompt Helper <text>", "website navigate Preview <url>") it runs so, the rest
 * filling the slots in order; a slot whose value came as its option ("--text") takes no word.
 * Any other count is left to the generic positional error.
 */
function targetFirst(
  command: Command,
  parsed: ParsedTokens,
  words: readonly Positional[],
): string | undefined {
  const selectors = Object.entries(command.options ?? {}).filter(
    ([, spec]) => spec.required && spec.selector,
  )
  const open = (command.positionals ?? []).filter(slot => !given(parsed, slot.name))
  return selectors.length === 1 &&
    !(selectors[0][0] in parsed.values) &&
    words.length === open.length + 1
    ? selectors[0][0]
    : undefined
}

/**
 * The one free-text value the command still requires ("note append" its --text, "project
 * rename" its --name): a second bare word can only be that.
 */
function requiredValue(command: Command, parsed: ParsedTokens): string | undefined {
  const missing = Object.entries(command.options ?? {}).filter(
    ([key, spec]) => spec.required && !spec.selector && !given(parsed, key),
  )
  return missing.length === 1 && isFreeText(...missing[0]) ? missing[0][0] : undefined
}

/**
 * Two words on a write that takes one target and requires nothing more ("note update Progress
 * <text>"): the second may be a value, and which one is never guessed. Each next command keeps
 * it under one option it fits: the option whose fixed list has the word, else each free-text
 * option. With the text already given as an option, the words are two targets.
 */
function secondWord(
  command: Command,
  parsed: ParsedTokens,
  target: string,
  words: readonly Positional[],
) {
  if (!commandWrites(command)) {
    return
  }
  const options = Object.entries(command.options ?? {})
  const listed = options.filter(
    ([key, spec]) =>
      !spec.selector &&
      !given(parsed, key) &&
      Array.isArray(spec.choices) &&
      spec.choices.includes(words[1].value),
  )
  const texts = options.filter(([key, spec]) => isFreeText(key, spec))
  if (!listed.length && texts.some(([key]) => given(parsed, key))) {
    return
  }
  const fits = listed.length
    ? listed
    : [...texts.filter(([, spec]) => spec.fileVariant), ...texts.filter(([, s]) => !s.fileVariant)]
  if (!fits.length) {
    return
  }
  const next = fits.slice(0, 3).map(([key]) =>
    line(
      parsed,
      new Map([
        [words[0].index, [`--${target}`, words[0].value, `--${key}`, words[1].value]],
        [words[1].index, []],
      ]),
    ),
  )
  usage(
    `"opencove ${command.path.join(' ')}" reads one bare word, its target; ${JSON.stringify(words[1].value)} needs its option. Nothing was changed.`,
    next.length === 1
      ? 'The next command is yours with both written as options.'
      : 'Each next command gives the word to one option; run the one you meant.',
    next,
  )
}

/**
 * Several targets on a command that takes one ("node get Progress Reviewer"): say so. A read
 * gets one command per target (at most 3). A write gets the first target alone, or, when it
 * takes several --<target>, the repeated form, previewed with --dry-run when it has one.
 */
function oneTarget(
  command: Command,
  parsed: ParsedTokens,
  key: string,
  targets: readonly string[],
  words: readonly Positional[],
): never {
  const name = command.path.join(' ')
  const writes = commandWrites(command)
  const drop = new Map<number, string[]>(words.map(word => [word.index, []]))
  const option = parsed.tokens.find(t => t.kind === 'option' && t.name === key)
  const withTargets = (values: readonly string[]) => {
    const replace = new Map(drop)
    const at = option?.index ?? words[0].index
    replace.set(
      at,
      values.flatMap(value => [`--${key}`, value]),
    )
    return line(parsed, replace)
  }
  const spec = command.options![key]
  const dryRun = command.options?.['dry-run'] && !('dry-run' in parsed.values) ? ' --dry-run' : ''
  const next = !writes
    ? [...new Set(targets)].slice(0, 3).map(value => withTargets([value]))
    : spec.multiple
      ? [withTargets(targets) + dryRun]
      : [withTargets(targets.slice(0, 1))]
  usage(
    `${name} takes one target; got ${targets.length}: ${targets.join(', ')}.${writes ? ' Nothing was changed.' : ''}`,
    writes && spec.multiple
      ? `Several targets are given as repeated --${key}.`
      : 'Run one command per target.',
    next,
  )
}
