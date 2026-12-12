import type { Command } from './command'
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
 * The selector option a bare word names on this command, as in "opencove node get Progress":
 * the command's only required selector (one that defaults to the caller only when it is the
 * command's own noun, like "space get"), or, without one, the selector named after the noun
 * ("node delete"). Commands with positional slots of their own have none.
 */
export function primaryTarget(command: Command): string | undefined {
  if (command.positionals?.length) {
    return undefined
  }
  const selectors = Object.entries(command.options ?? {}).filter(([, spec]) => spec.selector)
  const required = selectors.filter(
    ([key, spec]) => spec.required && (!spec.defaultSelf || key === command.path[0]),
  )
  if (required.length) {
    return required.length === 1 ? required[0][0] : undefined
  }
  return selectors.find(([key]) => key === command.path[0])?.[0]
}

function line(parsed: ParsedTokens, replace: Map<number, string[]>) {
  const words = parsed.origin.flatMap((tokens, index) => replace.get(index) ?? tokens)
  return ['opencove', ...words.map(shellWord)].join(' ')
}

/** Words after the command path, in order. */
function freeWords(command: Command, parsed: ParsedTokens): Positional[] {
  return parsed.tokens
    .filter((token): token is Positional => token.kind === 'positional')
    .slice(command.path.length)
}

/**
 * Words that directly follow a single-valued text option's value ("--title README reader")
 * where the command has no slot for them: refused with the quoted command, never guessed.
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
    spec?.type !== 'string' ||
    spec.multiple ||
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

/**
 * Applies the positional target shorthand to parsed values. Returns true when the free words
 * became the target option's value(s); otherwise the caller reports the words as before.
 */
export function takePositionalTarget(
  command: Command,
  parsed: ParsedTokens,
  values: Record<string, unknown>,
): boolean {
  const key = primaryTarget(command)
  const target = key !== undefined && !(key in parsed.values) ? key : undefined
  unquotedValue(command, parsed, target)
  const words = freeWords(command, parsed)
  const afterOption = words.length
    ? parsed.tokens[parsed.tokens.indexOf(words[0]) - 1]?.kind === 'option'
    : false
  if (key !== undefined && !target && words.length === 1 && !afterOption && !command.options?.to) {
    // "node get note-x --node note-x": the target twice. The same value runs; two differ.
    const given = [parsed.values[key]].flat().map(String)
    if (given.length === 1 && given[0] === words[0].value) {
      return true
    }
    if (given.length === 1 && !command.options![key].multiple) {
      oneTarget(command, parsed, key, [...given, words[0].value], words)
    }
  }
  if (!target) {
    strayTarget(command, parsed, words)
    return false
  }
  if (!words.length) {
    return false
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
  return true
}

/**
 * A command with positional slots and one required selector: the caller wrote the target
 * first ("website navigate Preview <url>"), so the first free word is the target and the rest
 * keep their order for the slots. Anything else is left to the generic positional error.
 */
function strayTarget(command: Command, parsed: ParsedTokens, words: Positional[]) {
  const selectors = Object.entries(command.options ?? {}).filter(
    ([, spec]) => spec.required && spec.selector,
  )
  if (
    selectors.length !== 1 ||
    selectors[0][0] in parsed.values ||
    words.length !== (command.positionals?.length ?? 0) + 1
  ) {
    return
  }
  const [key, spec] = selectors[0]
  const replace = new Map<number, string[]>([[words[0].index, []]])
  const path = parsed.tokens.filter(t => t.kind === 'positional')[command.path.length - 1]
  replace.set(path.index, [...parsed.origin[path.index], `--${key}`, words[0].value])
  usage(
    `"opencove ${command.path.join(' ')}" takes its ${spec.selector} as --${key}, not as a positional argument. Nothing was changed.`,
    REWRITE_HINT,
    [line(parsed, replace)],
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
