import type { Command, OptionSpec } from './command'
import { CliError } from './errors'
import { redirectFor, type RedirectTarget } from './commandRedirects'
import { shellWord } from './shellWord'
import { editDistance } from './suggestions'
import { globals } from './args'

/**
 * The command a word list names: the longest command path that prefixes the words. A command
 * whose path is a prefix of longer commands coexists with them (node update next to node
 * update note); words after the path are that command's positionals.
 */
export function resolveCommandPath(
  commands: readonly Command[],
  words: readonly string[],
): Command | undefined {
  let best: Command | undefined
  for (const command of commands) {
    if (
      command.path.length <= words.length &&
      command.path.every((part, i) => words[i] === part) &&
      (!best || command.path.length > best.path.length)
    ) {
      best = command
    }
  }
  return best
}

/** The longest prefix of words that some command path starts with (0 for the root). */
export function knownGroupDepth(commands: readonly Command[], words: readonly string[]): number {
  let depth = 0
  while (
    depth < words.length &&
    commands.some(
      c => c.path.length > depth && words.slice(0, depth + 1).every((w, i) => c.path[i] === w),
    )
  ) {
    depth++
  }
  return depth
}

/** The next words under a group, in registry order. */
export function groupChildren(commands: readonly Command[], group: readonly string[]): string[] {
  return [
    ...new Set(
      commands
        .filter(c => c.path.length > group.length && group.every((w, i) => c.path[i] === w))
        .map(c => c.path[group.length]),
    ),
  ]
}

/** Options and positionals of a guess that matched no command, read without a command spec. */
export interface LooseArgs {
  /** Every value given per option, in order; true for a flag without a value. */
  options: Readonly<Record<string, readonly (string | true)[]>>
  /** Booleans the caller turned off (--no-x, --x false). */
  negated: ReadonlySet<string>
  positionals: readonly string[]
  /** A word the reader could not attribute, such as an unknown short flag. */
  unreadable?: boolean
}

export function looseArgs(
  argv: readonly string[],
  specs: Readonly<Record<string, OptionSpec>>,
  pathLength: number,
): LooseArgs {
  const options: Record<string, (string | true)[]> = {}
  const negated = new Set<string>()
  const words: string[] = []
  let unreadable = false
  const add = (key: string, value: string | true) => (options[key] ??= []).push(value)
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') {
      words.push(...argv.slice(i + 1))
      break
    }
    if (!arg.startsWith('-') || arg === '-' || /^-\d/.test(arg)) {
      words.push(arg)
      continue
    }
    if (!arg.startsWith('--')) {
      const letter = arg.slice(1)
      const key =
        letter === 'o'
          ? 'output'
          : letter === 'h'
            ? 'help'
            : Object.keys(specs).find(name => specs[name].short === letter)
      if (!key) {
        unreadable = true
      } else if (specs[key]?.type !== 'boolean' && argv[i + 1] !== undefined) {
        add(key, argv[++i])
      } else {
        add(key, true)
      }
      continue
    }
    const equals = arg.indexOf('=')
    const key = arg.slice(2, equals === -1 ? undefined : equals)
    const spec = specs[key]
    const next = argv[i + 1]
    const value =
      equals !== -1
        ? arg.slice(equals + 1)
        : (spec
              ? spec.type !== 'boolean' || next === 'true' || next === 'false'
              : key.endsWith('-file') || (next !== undefined && !next.startsWith('--'))) &&
            next !== undefined
          ? argv[++i]
          : true
    if (key.startsWith('no-') && value === true && specs[key.slice(3)]?.type === 'boolean') {
      negated.add(key.slice(3))
    } else if (spec?.type === 'boolean' && value === 'false') {
      negated.add(key)
    } else {
      add(key, value)
    }
  }
  return { options, negated, positionals: words.slice(pathLength), unreadable }
}

function commandLine(words: readonly string[]) {
  return ['opencove', ...words].map((word, i) => (i === 0 ? word : shellWord(word))).join(' ')
}

/**
 * A complete command for target built from what the caller passed, or undefined when an
 * option the target needs is missing or the guess cannot be carried as written (a repeated
 * single-valued option, an option the target lacks, more free words than slots). Values are
 * taken from the redirect's sources first, then from an option of the same name.
 */
export function targetCommand(
  command: Command,
  args: LooseArgs,
  target: Pick<RedirectTarget, 'from' | 'needs' | 'fixed'> = {},
): string | undefined {
  if (args.unreadable) {
    return undefined
  }
  const usedOptions = new Set<string>()
  const usedWords = new Set<number>()
  const valuesOf = (name: string): readonly (string | true)[] | false | undefined => {
    for (const source of target.from?.[name] ?? [name]) {
      if (typeof source === 'number') {
        if (args.positionals[source] !== undefined) {
          usedWords.add(source)
          return [args.positionals[source]]
        }
      } else if (args.negated.has(source)) {
        usedOptions.add(source)
        return false
      } else if (args.options[source]) {
        usedOptions.add(source)
        return args.options[source]
      }
    }
    return undefined
  }
  const flags: string[] = []
  const specs = Object.entries(command.options ?? {})
  for (const [name, spec] of [
    ...specs,
    ...Object.entries(globals).filter(([n]) => !command.options?.[n]),
  ]) {
    const file = args.options[`${name}-file`]
    const found = valuesOf(name)
    if (spec.fileVariant && file && found === undefined) {
      if (file.length !== 1 || file[0] === true) {
        return undefined
      }
      usedOptions.add(`${name}-file`)
      flags.push(`--${name}-file`, file[0])
      continue
    }
    if (found === undefined) {
      if ((spec.required && !spec.defaultSelf) || target.needs?.includes(name)) {
        return undefined
      }
      continue
    }
    if (found === false) {
      if (spec.type !== 'boolean') {
        return undefined
      }
      flags.push(`--no-${name}`)
      continue
    }
    if (found.length > 1 && !spec.multiple) {
      return undefined
    }
    for (const item of found) {
      if (spec.type === 'boolean' ? item !== true && item !== 'true' : item === true) {
        return undefined
      }
      flags.push(
        ...(item === true || spec.type === 'boolean' ? [`--${name}`] : [`--${name}`, item]),
      )
    }
  }
  if ([...Object.keys(args.options), ...args.negated].some(name => !usedOptions.has(name))) {
    return undefined
  }
  // The caller's positional words that no option took fill the target's positional slots.
  const free = args.positionals.filter((_, index) => !usedWords.has(index))
  const slots = command.positionals ?? []
  if (
    free.length > slots.length ||
    slots.some((slot, i) => slot.required && free[i] === undefined)
  ) {
    return undefined
  }
  const fixed = target.fixed ?? []
  const dash = free.findIndex(word => word.startsWith('-'))
  return commandLine(
    dash === -1
      ? [...command.path, ...free, ...flags, ...fixed]
      : [...command.path, ...flags, ...fixed, ...free.slice(0, dash), '--', ...free.slice(dash)],
  )
}

function nearestCommand(
  commands: readonly Command[],
  words: readonly string[],
  depth: number,
): string | undefined {
  const paths = [
    ...new Set(commands.flatMap(c => c.path.map((_, i) => c.path.slice(0, i + 1).join(' ')))),
  ]
  for (let length = words.length; length > depth; length--) {
    const typed = words.slice(0, length).join(' ')
    const nearest = paths
      .filter(path => path.split(' ').length === length)
      .map(path => ({ path, distance: editDistance(typed, path) }))
      .filter(({ path, distance }) => distance <= 2 || path.startsWith(typed))
      .sort((a, b) => a.distance - b.distance || a.path.localeCompare(b.path))[0]
    if (nearest) {
      return nearest.path
    }
  }
  return undefined
}

/**
 * Whether a command removes, stops, archives or closes something and can preview it: such a
 * command declares --dry-run and --including-self (it could close the caller's own node).
 */
function removesWithPreview(command: Command): boolean {
  return Boolean(command.options?.['dry-run'] && command.options['including-self'])
}

/**
 * The error for words that name no command: a curated redirect when the intent exists under
 * another name, the missing verb of a known group, or the unknown word with its siblings.
 */
export function unknownCommandError(
  commands: readonly Command[],
  words: readonly string[],
  args: (pathLength: number) => LooseArgs,
  globalNames: ReadonlySet<string>,
): CliError {
  const find = (path: readonly string[]) => commands.find(c => c.path.join(' ') === path.join(' '))
  const match = redirectFor(commands, words)
  if (match) {
    const loose = args(match.guess.length)
    const next = match.redirect.targets.flatMap(target => {
      const command = find(target.path)
      const help = `${commandLine(target.path)} --help`
      if (!command) {
        return [help]
      }
      if (!removesWithPreview(command)) {
        return [targetCommand(command, loose, target) ?? help]
      }
      // A guessed verb never hands back a removal first: the preview, then the command itself.
      const fixed = (target.fixed ?? []).filter(word => word !== '--dry-run')
      const preview = targetCommand(command, loose, { ...target, fixed: [...fixed, '--dry-run'] })
      const plain = targetCommand(command, loose, { ...target, fixed })
      return preview && plain ? [preview, plain] : [help]
    })
    return new CliError(
      'cli.usage',
      2,
      `"opencove ${match.guess.join(' ')}" is not a command. ${match.redirect.message} Nothing was changed.`,
      next[0]?.endsWith(' --help') ? 'The next command shows its options.' : undefined,
      undefined,
      undefined,
      [...new Set(next)],
    )
  }
  const depth = knownGroupDepth(commands, words)
  const group = words.slice(0, depth)
  const children = groupChildren(commands, group)
  const groupLine = commandLine(group)
  if (depth === words.length) {
    // A child is offered as a complete command only when it takes every option the caller gave.
    const loose = args(depth)
    const given = [...Object.keys(loose.options), ...loose.negated].filter(
      name => !globalNames.has(name),
    )
    const complete = commands
      .filter(
        c =>
          given.length > 0 &&
          c.path.length === depth + 1 &&
          group.every((w, i) => c.path[i] === w) &&
          given.every(
            name => c.options?.[name] || c.options?.[name.replace(/-file$/, '')]?.fileVariant,
          ),
      )
      .map(c => targetCommand(c, loose))
      .filter((line): line is string => line !== undefined)
    return new CliError(
      'cli.usage',
      2,
      `"${groupLine}" needs a command: ${[...children].sort().join(', ')}.`,
      'The last next command says what each one does.',
      undefined,
      undefined,
      [...complete, `${groupLine} --help`],
    )
  }
  const nearest = nearestCommand(commands, words, depth)
  const unknown = words.slice(0, depth + 1).join(' ')
  return new CliError(
    'cli.usage',
    2,
    `Unknown command "${unknown}".${depth ? ` "${groupLine}" has: ${[...children].sort().join(', ')}.` : ''}`,
    nearest
      ? `Did you mean ${JSON.stringify(nearest)}? The next command shows it.`
      : 'The next command lists its commands.',
    undefined,
    undefined,
    [nearest ? `${commandLine(nearest.split(' '))} --help` : `${groupLine} --help`],
  )
}
