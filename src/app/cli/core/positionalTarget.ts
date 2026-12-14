import { callerWords } from './callerWords'
import type { Command, OptionSpec, PositionalSpec } from './command'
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

/**
 * The caller's line with some of its words replaced (origin index → words). Options never land
 * after `--`: a replaced word that sat after it moves before it, and a `--` with nothing left
 * after it is dropped.
 */
/** The caller's command with tokens replaced; `extra` words go before any `--`. */
function line(parsed: ParsedTokens, replace: Map<number, string[]>, extra: readonly string[] = []) {
  const end = parsed.tokens.find(token => token.kind === 'option-terminator')?.index
  const before: string[] = []
  const after: string[] = []
  parsed.origin.forEach((tokens, index) => {
    const words = replace.get(index) ?? tokens
    if (end === undefined || index < end) {
      before.push(...words)
    } else if (index > end) {
      ;(replace.has(index) ? before : after).push(...words)
    }
  })
  before.push(...extra)
  const words = callerWords(after.length ? [...before, '--', ...after] : before)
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

/** Words a caller puts after a stream command out of habit ("events watch"). */
const STREAM_VERBS: ReadonlySet<string> = new Set(['watch', 'tail', 'follow', 'stream'])

/** What the free words after the command path still have to fill. */
interface WordNeeds {
  /** The target option a bare word names, when the caller did not write it. */
  target?: string
  /** The one free-text option the command still requires ("note append" its --text). */
  value?: string
  /** The command's own slots that no option filled. */
  slots: PositionalSpec[]
  /** How many words that reads. */
  count: number
}

function wordNeeds(command: Command, parsed: ParsedTokens): WordNeeds {
  const key = primaryTarget(command)
  if (key !== undefined) {
    const target = key in parsed.values ? undefined : key
    const value = requiredValue(command, parsed)
    return { target, value, slots: [], count: (target ? 1 : 0) + (value ? 1 : 0) }
  }
  const selectors = Object.entries(command.options ?? {}).filter(
    ([, spec]) => spec.required && spec.selector,
  )
  const target =
    selectors.length === 1 && !(selectors[0][0] in parsed.values) ? selectors[0][0] : undefined
  const slots = (command.positionals ?? []).filter(slot => !given(parsed, slot.name))
  return { target, slots, count: slots.length + (target ? 1 : 0) }
}

/** The words of a free-text value, joined as the caller would have quoted them. */
function joined(words: readonly Positional[]): string {
  return words.map(word => word.value).join(' ')
}

/** "its target and its text": what each bare word is read as. */
function readings(needs: WordNeeds): string[] {
  return [
    ...(needs.target ? ['its target'] : []),
    ...(needs.value ? [`its ${needs.value}`] : []),
    ...needs.slots.map(slot => `its ${slot.name}`),
  ]
}

function countWords(count: number): string {
  return count === 1 ? 'one bare word' : count === 2 ? 'two bare words' : `${count} bare words`
}

/**
 * Words that directly follow the value of a free-text or name option ("--title README reader")
 * where the command reads fewer words than it got: refused with the quoted command, never
 * guessed. A value from a fixed list, an ID or a number cannot have lost a word, and a selector
 * value takes no word while the command still needs one for its text.
 */
function unquotedValue(command: Command, parsed: ParsedTokens, needs: WordNeeds) {
  const words = freeWords(command, parsed)
  const extra = words.length - needs.count
  for (const [i, token] of parsed.tokens.entries()) {
    const spec = token.kind === 'option' ? command.options?.[token.name] : undefined
    if (token.kind !== 'option' || token.value === undefined || !spec) {
      continue
    }
    const glues = isFreeText(token.name, spec) || (spec.selector && !spec.multiple && !needs.value)
    const run: Positional[] = []
    for (let at = i + 1; parsed.tokens[at]?.kind === 'positional'; at += 1) {
      run.push(parsed.tokens[at] as Positional)
    }
    const following = run.filter(word => words.includes(word))
    // More words follow than are extra: the first ones continue the value, the rest still fill
    // what the command reads, unless an open text slot takes them ("terminal run").
    const stray =
      following.length > extra && extra > 0 && !needs.slots.some(slot => slot.freeText)
        ? following.slice(0, extra)
        : following
    // One word after the text, and no target: the word may be either.
    const either =
      extra === 0 && stray.length === 1 && words.length === 1 && needs.target !== undefined
    // The quoted reading leaves the target out: offered only where the command can run without it.
    const quotedRuns =
      !either ||
      !command.options![needs.target!].required ||
      command.options![needs.target!].defaultSelf
    if (!glues || !stray.length || (stray.length !== extra && !either)) {
      continue
    }
    const value = [token.value, ...stray.map(word => word.value)].join(' ')
    // The words after the joined ones move before the option, so they stay bare words.
    const rest = following.slice(stray.length)
    const drop = new Map(following.map(word => [word.index, []]))
    const option = spelling(parsed, token.index, token.name)
    const quotedLine = [...rest.map(word => word.value), option, value]
    const next = quotedRuns ? [line(parsed, new Map([...drop, [token.index, quotedLine]]))] : []
    if (either) {
      const replace = new Map<number, string[]>(drop)
      const path = parsed.tokens.filter(t => t.kind === 'positional')[command.path.length - 1]
      replace.set(path.index, [...parsed.origin[path.index], `--${needs.target}`, stray[0].value])
      next.push(line(parsed, replace))
    }
    const quoted = stray.map(word => word.value).join(' ')
    usage(
      `Unexpected word${stray.length > 1 ? 's' : ''} ${JSON.stringify(quoted)} after ${option} ${token.value} for "opencove ${command.path.join(' ')}": values with spaces need quotes. Nothing was changed.`,
      `Quote the whole value, for example ${option} ${shellWord(value)}.`,
      next,
    )
  }
}

/** The option as the caller spelled it ("--note" for --node on "note append"). */
function spelling(parsed: ParsedTokens, index: number, name: string): string {
  const spelled = /^--([^=]+)$/.exec(parsed.origin[index]?.[0] ?? '')?.[1]
  return `--${spelled ?? name}`
}

/** What the bare words became. */
export interface TakenWords {
  /** The options the words filled; they count as written by the caller. */
  options: string[]
  /** How many leading free words that used; the rest fill the command's own slots. */
  words: number
  /** The command's slot values, when words were joined into one. */
  slots?: string[]
}

/**
 * Applies the bare-word rule to parsed values. Order does not matter: the words fill what the
 * command still needs (its target, then its required text, or its own slots). More words than
 * that are unquoted text: refused, with a `next` that keeps every word. Returns what the words
 * became; without it the caller reports the words as before.
 */
export function takePositionalTarget(
  command: Command,
  parsed: ParsedTokens,
  values: Record<string, unknown>,
): TakenWords | undefined {
  const words = freeWords(command, parsed)
  if (!words.length) {
    return undefined
  }
  const needs = wordNeeds(command, parsed)
  unquotedValue(command, parsed, needs)
  const key = primaryTarget(command)
  if (key === undefined) {
    return slotWords(command, parsed, values, needs, words)
  }
  const spec = command.options![key]
  if (needs.value !== undefined && (!spec.multiple || !needs.target)) {
    if (words.length === needs.count) {
      if (needs.target) {
        values[needs.target] = words[0].value
      }
      values[needs.value] = words.at(-1)!.value
      return { options: [...(needs.target ? [needs.target] : []), needs.value], words: needs.count }
    }
    if (words.length > needs.count) {
      unquotedText(command, parsed, needs, words)
    }
  }
  if (!needs.target) {
    const afterOption = parsed.tokens[parsed.tokens.indexOf(words[0]) - 1]?.kind === 'option'
    if (words.length === 1 && !afterOption && !command.options?.to) {
      // "node get note-x --node note-x": the target twice. The same value runs; two differ.
      const stated = [parsed.values[key]].flat().map(String)
      if (stated.length === 1 && stated[0] === words[0].value) {
        return { options: [key], words: 1 }
      }
      if (stated.length === 1 && !spec.multiple) {
        oneTarget(command, parsed, key, [...stated, words[0].value], words)
      }
    }
    return undefined
  }
  const target = needs.target
  if (command.stream && spec.multiple && STREAM_VERBS.has(words[0].value)) {
    // "events watch Helper": the stream is the watch; "--node watch" still names a node "watch".
    usage(
      `"opencove ${command.path.join(' ')}" is the stream itself; ${JSON.stringify(words[0].value)} is not one of its verbs.`,
      'The next command is yours without that word.',
      [line(parsed, new Map([[words[0].index, []]]))],
    )
  }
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
  if (words.length >= 2 && !spec.multiple && !destination) {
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
 * More words than the command reads while it still needs its text: the first word is the
 * target when that is missing too, and the rest is the text, joined. Refused, never guessed.
 */
function unquotedText(
  command: Command,
  parsed: ParsedTokens,
  needs: WordNeeds,
  words: readonly Positional[],
  text: readonly Positional[] = needs.target ? words.slice(1) : words,
): never {
  const option = needs.value ?? needs.slots.find(slot => slot.freeText)!.name
  const replace = new Map<number, string[]>(text.map(word => [word.index, []]))
  const slotOption = needs.value !== undefined || command.options?.[option] !== undefined
  const quoted = slotOption ? [`--${option}`, joined(text)] : [joined(text)]
  if (needs.target) {
    // The target as its option, the text right after it when it is an option too.
    replace.set(words[0].index, [
      `--${needs.target}`,
      words[0].value,
      ...(slotOption ? quoted : []),
    ])
  }
  if (!needs.target || !slotOption) {
    replace.set(text[0].index, quoted)
  }
  const read = readings(needs)
  usage(
    `"opencove ${command.path.join(' ')}" reads ${countWords(needs.count)}, ${read.join(' and ')}; got ${words.length}. Text with spaces needs quotes.${commandWrites(command) ? ' Nothing was changed.' : ''}`,
    'The next command keeps every word, the text quoted.',
    [line(parsed, replace)],
  )
}

/**
 * A command with positional slots of its own ("agent prompt Helper <text>", "website navigate
 * Preview <url>"), or with neither slots nor a bare-word target ("node create note"): one word
 * more than the slots take is the target, run so; the words after `--` are the command of
 * "terminal run"; several search words are the query; any other extra word is refused, naming it.
 */
function slotWords(
  command: Command,
  parsed: ParsedTokens,
  values: Record<string, unknown>,
  needs: WordNeeds,
  words: readonly Positional[],
): TakenWords | undefined {
  if (needs.target && words.length === needs.count) {
    if (!command.positionals?.length) {
      // "mount list Sample": the word may be the Space or project, or a name; never guessed.
      const replace = new Map<number, string[]>([[words[0].index, []]])
      const path = parsed.tokens.filter(t => t.kind === 'positional')[command.path.length - 1]
      replace.set(path.index, [...parsed.origin[path.index], `--${needs.target}`, words[0].value])
      usage(
        `"opencove ${command.path.join(' ')}" takes its ${command.options![needs.target].selector} as --${needs.target}, not as positional arguments. Nothing was changed.`,
        REWRITE_HINT,
        [line(parsed, replace)],
      )
    }
    values[needs.target] = words[0].value
    return { options: [needs.target], words: 1 }
  }
  if (words.length <= needs.count) {
    return undefined
  }
  const offset = needs.target ? 1 : 0
  const last = needs.slots.at(-1)
  if (last?.freeText) {
    const text = words.slice(offset + needs.slots.length - 1)
    const leading = words.slice(0, offset + needs.slots.length - 1).map(word => word.value)
    const fills = (value: string): TakenWords => {
      if (needs.target) {
        values[needs.target] = words[0].value
      }
      return {
        options: needs.target ? [needs.target] : [],
        words: words.length,
        slots: [...leading.slice(offset), value],
      }
    }
    const terminator = parsed.tokens.findIndex(token => token.kind === 'option-terminator')
    if (last.name === 'command' && terminator >= 0 && parsed.tokens.indexOf(text[0]) > terminator) {
      // "terminal run -- npm test --watch": after --, every word is the command's.
      return fills(text.map(word => shellWord(word.value)).join(' '))
    }
    if (!commandWrites(command) && needs.slots.length === 1 && last.name === 'text') {
      // "search dark mode": every word is a search term anyway; a word with spaces stays a phrase.
      return fills(
        text
          .map(word =>
            /\s/.test(word.value) && !word.value.includes('"') ? `"${word.value}"` : word.value,
          )
          .join(' '),
      )
    }
    unquotedText(command, parsed, needs, words, text)
  }
  if (command.positionals?.length && needs.count && words.length === needs.count + 1) {
    // "website navigate Docs https://example.org extra": nothing here is free text.
    const extra = words.at(-1)!
    usage(
      `"opencove ${command.path.join(' ')}" reads ${needs.count} bare word${needs.count === 1 ? '' : 's'}, ${readings(needs).join(' and ')}; ${JSON.stringify(extra.value)} is one too many.${commandWrites(command) ? ' Nothing was changed.' : ''}`,
      'The next command is yours without the extra word.',
      [line(parsed, new Map([[extra.index, []]]))],
    )
  }
  if (!needs.count && !command.positionals?.length) {
    const text = requiredValue(command, parsed)
    const value = text ?? requiredPlainValue(command, parsed)
    if (value !== undefined && words.length === 1) {
      // "space create Research", "project add ./repo": the one value the command still
      // requires, so the word is it.
      values[value] = words[0].value
      return { options: [value], words: 1 }
    }
    if (text !== undefined) {
      unquotedText(command, parsed, { value: text, slots: [], count: 1 }, words)
    }
    // "node create note Hello world": the words are a value, and which one is never guessed.
    textOptions(command, parsed, words, [], words[0])
  }
  return undefined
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

/** The one value of any kind the command still requires ("project add" its --path, an ID). */
function requiredPlainValue(command: Command, parsed: ParsedTokens): string | undefined {
  const missing = Object.entries(command.options ?? {}).filter(
    ([key, spec]) => spec.required && !spec.selector && !given(parsed, key),
  )
  return missing.length === 1 && missing[0][1].type === 'string' && !missing[0][1].multiple
    ? missing[0][0]
    : undefined
}

/**
 * Two or more words on a write that takes one target and requires nothing more ("note update
 * Progress <text>"): the rest may be a value, and which one is never guessed. Each next command
 * keeps the words, joined, under one option they fit: the option whose fixed list has the word,
 * else each free-text option. With the text already given as an option, the words are targets.
 */
function secondWord(
  command: Command,
  parsed: ParsedTokens,
  target: string,
  words: readonly Positional[],
) {
  textOptions(command, parsed, words.slice(1), [`--${target}`, words[0].value], words[0])
}

function textOptions(
  command: Command,
  parsed: ParsedTokens,
  rest: readonly Positional[],
  lead: string[],
  anchor: Positional,
) {
  if (!commandWrites(command) || !rest.length) {
    return
  }
  const value = joined(rest)
  const options = Object.entries(command.options ?? {})
  const listed = options.filter(
    ([key, spec]) =>
      !spec.selector &&
      !given(parsed, key) &&
      Array.isArray(spec.choices) &&
      spec.choices.includes(value),
  )
  const free = options.filter(([key, spec]) => isFreeText(key, spec))
  // Beside a target, a text already given makes the words targets. Without one ("node create
  // note Minutes --text hello") they can only be a text option the caller has not written yet.
  if (!listed.length && lead.length && free.some(([key]) => given(parsed, key))) {
    return
  }
  const texts = lead.length ? free : free.filter(([key]) => !given(parsed, key))
  const fits = listed.length
    ? listed
    : [...texts.filter(([, spec]) => spec.fileVariant), ...texts.filter(([, s]) => !s.fileVariant)]
  if (!fits.length) {
    return
  }
  const next = fits.slice(0, 3).map(([key]) => {
    const replace = new Map<number, string[]>(rest.map(word => [word.index, []]))
    replace.set(anchor.index, [...lead, `--${key}`, value])
    return line(parsed, replace)
  })
  const name = `"opencove ${command.path.join(' ')}"`
  usage(
    rest.length === 1
      ? `${name} reads ${lead.length ? 'one bare word, its target' : 'no bare word'}; ${JSON.stringify(value)} needs its option. Nothing was changed.`
      : `${name} reads ${lead.length ? 'one bare word, its target' : 'no bare word'}; got ${rest.length + (lead.length ? 1 : 0)}. Text with spaces needs quotes and its option. Nothing was changed.`,
    next.length === 1
      ? 'The next command is yours with the words written as options.'
      : 'Each next command gives the words to one option; run the one you meant.',
    next,
  )
}
/**
 * Several targets on a command that takes one ("node get Progress Reviewer"): say so. Bare words
 * in a row are most often one name written without quotes ("task get Fix login"), so that
 * reading comes first. Then a read gets one command per target (3 commands at most); a write
 * gets the first target alone, or, when it takes several --<target>, the repeated form. Each
 * write line comes as its --dry-run first, then the real run, when the command has --dry-run.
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
  const withTargets = (values: readonly string[], extra: readonly string[] = []) => {
    const replace = new Map(drop)
    const at = option?.index ?? words[0].index
    replace.set(
      at,
      values.flatMap(value => [`--${key}`, value]),
    )
    return line(parsed, replace, extra)
  }
  const spec = command.options![key]
  const dryRun = Boolean(command.options?.['dry-run'] && !('dry-run' in parsed.values))
  const oneName =
    !option &&
    words.length > 1 &&
    words.length === targets.length &&
    words.every((word, at) => at === 0 || word.index === words[at - 1].index + 1)
  const each = !writes
    ? [...new Set(targets)].map(value => [value])
    : [spec.multiple ? targets : targets.slice(0, 1)]
  const lines = [...(oneName ? [[joined(words)]] : []), ...each]
  // A write is previewed first: each line as a dry run, then the real run. --dry-run is a word
  // of the command, before any "--", never appended to the printed line.
  const next =
    writes && dryRun
      ? lines.flatMap(values => [withTargets(values, ['--dry-run']), withTargets(values)])
      : lines.slice(0, 3).map(values => withTargets(values))
  usage(
    `${name} takes one target; got ${targets.length}: ${targets.join(', ')}.${oneName ? ' A name with spaces needs quotes.' : ''}${writes ? ' Nothing was changed.' : ''}`,
    oneName
      ? 'The first next command reads the words as one name.'
      : writes && spec.multiple
        ? `Several targets are given as repeated --${key}.`
        : 'Run one command per target.',
    next,
  )
}

/**
 * Words left over that nothing reads and that are no one value's text ("node get --node A --pretty
 * B"): named, and `next` is the caller's line without them. Called before the generic error.
 */
export function extraWords(command: Command, parsed: ParsedTokens, used: number): void {
  const needs = wordNeeds(command, parsed)
  // The leading words fill what the command reads; the rest are extra.
  const extra = freeWords(command, parsed).slice(used ? used + needs.slots.length : needs.count)
  if (!extra.length) {
    return
  }
  const quoted = extra.map(word => JSON.stringify(word.value)).join(', ')
  const replace = new Map<number, string[]>(extra.map(word => [word.index, []]))
  const first = freeWords(command, parsed)[0]
  if (!used && needs.target && !command.positionals?.length && first !== extra[0]) {
    // "worktree create Review x": a command without slots takes its target as the option.
    replace.set(first.index, [`--${needs.target}`, first.value])
  }
  usage(
    `"opencove ${command.path.join(' ')}" reads no more bare words; ${quoted} ${extra.length === 1 ? 'is' : 'are'} extra.${commandWrites(command) ? ' Nothing was changed.' : ''}`,
    'The next command is yours without the extra words; a value with spaces needs quotes.',
    [line(parsed, replace)],
  )
}
