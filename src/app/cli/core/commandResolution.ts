import type { Command, OptionSpec } from './command'
import { CliError } from './errors'
import { redirectFor, type RedirectTarget } from './commandRedirects'
import { shellWord } from './shellWord'
import { editDistance } from './suggestions'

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
  options: Readonly<Record<string, string | true>>
  positionals: readonly string[]
}

export function looseArgs(
  argv: readonly string[],
  specs: Readonly<Record<string, OptionSpec>>,
  pathLength: number,
): LooseArgs {
  const options: Record<string, string | true> = {}
  const words: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') {
      words.push(...argv.slice(i + 1))
      break
    }
    if (!arg.startsWith('--')) {
      if (!arg.startsWith('-') || arg === '-') {
        words.push(arg)
      } else if (arg === '-o' && argv[i + 1] !== undefined) {
        options.output = argv[++i]
      }
      continue
    }
    const equals = arg.indexOf('=')
    const key = arg.slice(2, equals === -1 ? undefined : equals)
    if (equals !== -1) {
      options[key] = arg.slice(equals + 1)
      continue
    }
    const spec = specs[key]
    const next = argv[i + 1]
    const takesValue = spec
      ? spec.type !== 'boolean' || next === 'true' || next === 'false'
      : key.endsWith('-file') || (next !== undefined && !next.startsWith('--'))
    options[key] = takesValue && next !== undefined ? argv[++i] : true
  }
  return { options, positionals: words.slice(pathLength) }
}

function commandLine(words: readonly string[]) {
  return ['opencove', ...words].map((word, i) => (i === 0 ? word : shellWord(word))).join(' ')
}

/**
 * A complete command for target built from what the caller passed, or undefined when an
 * option the target needs is missing. Values are taken from the redirect's sources first,
 * then from an option of the same name.
 */
export function targetCommand(
  command: Command,
  args: LooseArgs,
  target: Pick<RedirectTarget, 'from' | 'needs' | 'fixed'> = {},
): string | undefined {
  const built: string[] = [...command.path]
  const value = (name: string) => {
    for (const source of target.from?.[name] ?? [name]) {
      const found = typeof source === 'number' ? args.positionals[source] : args.options[source]
      if (found !== undefined) {
        return found
      }
    }
    return undefined
  }
  for (const [name, spec] of Object.entries(command.options ?? {})) {
    const file = args.options[`${name}-file`]
    const found = value(name)
    if (spec.fileVariant && typeof file === 'string' && found === undefined) {
      built.push(`--${name}-file`, file)
      continue
    }
    if (found === undefined) {
      if ((spec.required && !spec.defaultSelf) || target.needs?.includes(name)) {
        return undefined
      }
      continue
    }
    if (spec.type === 'boolean') {
      if (found === true || found === 'true') {
        built.push(`--${name}`)
      }
    } else if (found !== true) {
      built.push(`--${name}`, found)
    }
  }
  return commandLine([...built, ...(target.fixed ?? [])])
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
  const match = redirectFor(words)
  if (match) {
    const loose = args(match.guess.length)
    const next = match.redirect.targets.map(target => {
      const command = find(target.path)
      return (
        (command && targetCommand(command, loose, target)) ?? `${commandLine(target.path)} --help`
      )
    })
    return new CliError(
      'cli.usage',
      2,
      `"opencove ${match.guess.join(' ')}" is not a command. ${match.redirect.message} Nothing was changed.`,
      `Run "${commandLine(match.redirect.targets[0].path)} --help" to see its options.`,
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
    const given = Object.keys(loose.options).filter(name => !globalNames.has(name))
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
      `Run "${groupLine} --help" to see what each one does.`,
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
      ? `Did you mean "opencove ${nearest}"?`
      : `Run "${groupLine} --help" to see its commands.`,
    undefined,
    undefined,
    [nearest ? `${commandLine(nearest.split(' '))} --help` : `${groupLine} --help`],
  )
}
