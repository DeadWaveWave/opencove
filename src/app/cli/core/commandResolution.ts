import type { Command, OptionSpec } from './command'
import { CliError } from './errors'
import { pluralOf, positionalSelector, redirectFor, type RedirectTarget } from './commandRedirects'
import { shellWord } from './shellWord'
import { editDistance, plausibleNames } from './suggestions'
import { optionWord } from './wordEdits'
import { MANAGED_CANVAS_NODE_KINDS } from '../../../shared/contracts/dto/nodeControl'
import { globals } from './args'
import { getControlSurfaceOperation } from '../../../shared/contracts/controlSurface/operations'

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
      // A bare-word command takes exactly its one word; other words name its group's commands.
      (command.wordRequired
        ? words.length === command.path.length + 1
        : command.path.length <= words.length) &&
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
  target: Pick<RedirectTarget, 'from' | 'needs' | 'fixed' | 'joinWords' | 'keepAccepted'> = {},
): string | undefined {
  const words = targetWords(command, args, target)
  return words && commandLine(words)
}

/**
 * targetCommand's words, unquoted: the argv the built command runs as. With keepAccepted, the
 * caller's options the target does not take are left out and named in `dropped` (`--x`,
 * `--no-y`): a line that drops any is only an answer's `next`, never run.
 */
function targetWords(
  command: Command,
  args: LooseArgs,
  target: Pick<RedirectTarget, 'from' | 'needs' | 'fixed' | 'joinWords' | 'keepAccepted'>,
  dropped: string[] = [],
): string[] | undefined {
  if (args.unreadable) {
    return undefined
  }
  const usedOptions = new Set<string>()
  const usedWords = new Set<number>()
  // The last word the redirect reads into a free-text option takes the words after it too:
  // "agent tell Helper hello there" is --text 'hello there'.
  const lastWord = Math.max(
    -1,
    ...Object.values(target.from ?? {}).flatMap(sources =>
      sources.filter((source): source is number => typeof source === 'number'),
    ),
  )
  const valuesOf = (name: string): readonly (string | true)[] | false | undefined => {
    for (const source of target.from?.[name] ?? [name]) {
      if (typeof source === 'number') {
        if (args.positionals[source] !== undefined) {
          const spec = command.options?.[name]
          const text =
            source === lastWord &&
            spec?.type === 'string' &&
            !spec.multiple &&
            !spec.selector &&
            !spec.choices
          const words = text ? args.positionals.slice(source) : [args.positionals[source]]
          words.forEach((_, i) => usedWords.add(source + i))
          return [words.join(' ')]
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
      flags.push(...optionWord(`${name}-file`, file[0]))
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
        ...(item === true || spec.type === 'boolean' ? [`--${name}`] : optionWord(name, item)),
      )
    }
  }
  const unused = [
    ...Object.keys(args.options)
      .filter(name => !usedOptions.has(name))
      .map(name => `--${name}`),
    ...[...args.negated].filter(name => !usedOptions.has(name)).map(name => `--no-${name}`),
  ]
  if (unused.length && !target.keepAccepted) {
    return undefined
  }
  dropped.push(...unused)
  // The caller's positional words that no option took fill the target's positional slots.
  const words = args.positionals.filter((_, index) => !usedWords.has(index))
  const free = target.joinWords && words.length > 1 ? [words.join(' ')] : words
  const slots = command.positionals ?? []
  if (
    free.length > slots.length ||
    slots.some((slot, i) => slot.required && free[i] === undefined) ||
    // A slot filled beside its own option ("--text hi there") would compete with it.
    slots.some(
      (slot, i) =>
        free[i] !== undefined &&
        (flags.includes(`--${slot.name}`) || flags.includes(`--${slot.name}-file`)),
    )
  ) {
    return undefined
  }
  const fixed = target.fixed ?? []
  const dash = free.findIndex(word => word.startsWith('-'))
  return dash === -1
    ? [...command.path, ...free, ...flags, ...fixed]
    : [...command.path, ...flags, ...fixed, ...free.slice(0, dash), '--', ...free.slice(dash)]
}

/**
 * The Advanced group of the root help: rarely the command a guess meant, so one is suggested
 * only within one edit (tests/unit/app/cliCommandRedirects.spec.ts walks the help's list).
 */
const advancedCommands: ReadonlySet<string> = new Set([
  'api',
  'events',
  'fs',
  'session',
  'pty',
  'mount',
  'endpoint',
  'worker',
  'runtime',
  'ping',
  'status',
])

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
    const [nearest] = plausibleNames(
      typed,
      paths.filter(path => path.split(' ').length === length),
      path => advancedCommands.has(path.split(' ')[0]),
    )
    if (nearest) {
      return nearest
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

const verbFirstRule = 'Commands are "opencove <noun> <verb>":'

/** The words with a plural first noun read as its singular: "tasks" → "task". */
export function singularFirstNoun(
  commands: readonly Command[],
  words: readonly string[],
): string[] {
  const noun = nounOf(commands, words[0])
  return noun ? [noun, ...words.slice(1)] : [...words]
}

/** The registry noun a word names, singular or plural (tasks, activities). */
function nounOf(commands: readonly Command[], word: string | undefined): string | undefined {
  return [...new Set(commands.filter(c => c.path.length > 1).map(c => c.path[0]))].find(
    noun => word !== undefined && (word === noun || word === pluralOf(noun)),
  )
}

/**
 * The words reordered into "<noun> <verb>" when the caller put the verb first or the noun in
 * the plural ("delete node X", "nodes list"), with the sentence that names the rule; only when
 * the reordered words name a command, a command group or a redirect.
 */
function reorderedGuess(
  commands: readonly Command[],
  words: readonly string[],
): { words: string[]; rule: string } | undefined {
  if (words.length < 2 || knownGroupDepth(commands, words) > 0) {
    return undefined
  }
  const plural = nounOf(commands, words[0])
  const object = nounOf(commands, words[1])
  const guesses = [
    ...(plural && plural !== words[0]
      ? [{ words: [plural, ...words.slice(1)], rule: 'Nouns are singular:' }]
      : []),
    ...(object
      ? [
          {
            words: [object, words[0], ...words.slice(2)],
            rule: verbFirstRule,
          },
        ]
      : []),
  ]
  return guesses.find(
    guess =>
      knownGroupDepth(commands, guess.words) >= 2 ||
      (redirectFor(commands, guess.words)?.guess.length ?? 0) >= 2,
  )
}

/** The command a redirect target names; the root (path []) carries global flags like --version. */
function targetOf(commands: readonly Command[], path: readonly string[]): Command | undefined {
  return path.length
    ? commands.find(c => c.path.join(' ') === path.join(' '))
    : { path: [], summary: '', connect: false }
}

/** The next commands for redirect targets: built from the caller's words, removals previewed. */
/**
 * Which OpenCove the caller talks to. An answer keeps only these: -o, --fields, --limit and
 * --timeout were meant for the missing command and can fail on the target ("has no text output").
 */
const CONNECTION_OPTIONS: ReadonlySet<string> = new Set([
  'endpoint',
  'token',
  'user-data',
  'request-timeout',
] satisfies (keyof typeof globals)[])

/** The caller's connection options only (--user-data, --endpoint, …): an answer keeps where it runs. */
function globalsOnly(args: LooseArgs): LooseArgs {
  const global = (name: string) => CONNECTION_OPTIONS.has(name) && Object.hasOwn(globals, name)
  return {
    options: Object.fromEntries(Object.entries(args.options).filter(([name]) => global(name))),
    negated: new Set([...args.negated].filter(global)),
    positionals: [],
  }
}

function nextLines(
  commands: readonly Command[],
  targets: readonly RedirectTarget[],
  loose: LooseArgs,
  /**
   * An answer's target is only where to look next, so the caller's command words and options are
   * not carried: they were meant for the command that does not exist ("node restore --node X"
   * names the deleted node, while activity list --node names the caller). Connection options are
   * kept: they say which OpenCove the caller talks to (--user-data).
   */
  answer?: true,
): string[] {
  return targets
    .filter(target => target.when?.(loose) ?? true)
    .flatMap(target => {
      const command = targetOf(commands, target.path)
      const help = `${commandLine(target.path)} --help`
      if (!command) {
        return [help]
      }
      if (!removesWithPreview(command)) {
        return [targetCommand(command, answer ? globalsOnly(loose) : loose, target) ?? help]
      }
      // A guessed verb never hands back a removal first: the preview, then the command itself.
      const fixed = (target.fixed ?? []).filter(word => word !== '--dry-run')
      const preview = targetCommand(command, loose, { ...target, fixed: [...fixed, '--dry-run'] })
      const plain = targetCommand(command, loose, { ...target, fixed })
      return preview && plain ? [preview, plain] : [help]
    })
}

/**
 * The node kind a word names: a noun `node create` makes, in the singular or the plural ("note",
 * "terminals"). The plural names the same kind, so both get the same answer.
 */
function kindNoun(commands: readonly Command[], word: string | undefined): string | undefined {
  return commands
    .filter(c => c.path.length === 3 && c.path[0] === 'node' && c.path[1] === 'create')
    .map(c => c.path[2])
    .find(kind => word !== undefined && (word === kind || word === pluralOf(kind)))
}

/**
 * The caller said which kind ("note rename Report", "terminals close --all"): every node command
 * whose --kind is the kind of its target carries it. Beside a named node it asserts the kind, so
 * a node of another kind with that name is refused instead of changed; beside a filter it keeps
 * the set to that kind. A --kind the caller wrote themselves is left as it is.
 */
function ofKind(
  commands: readonly Command[],
  targets: readonly RedirectTarget[],
  noun: string | undefined,
  loose: LooseArgs,
): readonly RedirectTarget[] {
  const kind = kindNoun(commands, noun)
  if (!kind || loose.options.kind) {
    return targets
  }
  const selects = (path: readonly string[]) =>
    path[0] === 'node' && targetOf(commands, path)?.options?.kind?.targetKind === true
  return targets.map(target =>
    selects(target.path) && !target.fixed?.includes('--kind')
      ? { ...target, fixed: [...(target.fixed ?? []), '--kind', kind] }
      : target,
  )
}

function redirectError(
  commands: readonly Command[],
  guess: readonly string[],
  message: string,
  targets: readonly RedirectTarget[],
  loose: LooseArgs,
  answer?: true,
): CliError {
  // The noun comes first or, in a verb-first guess ("delete note Report"), second.
  const noun = guess.slice(0, 2).find(word => kindNoun(commands, word) !== undefined)
  const carried = ofKind(commands, targets, noun, loose)
  return usageRedirect(
    guess,
    `${message}${droppedOptions(commands, carried, loose)}`,
    nextLines(commands, carried, loose, answer),
  )
}

/** The sentence naming the caller's options a keepAccepted target leaves out of `next`. */
function droppedOptions(
  commands: readonly Command[],
  targets: readonly RedirectTarget[],
  loose: LooseArgs,
): string {
  return targets
    .filter(target => target.keepAccepted && (target.when?.(loose) ?? true))
    .map(target => {
      const command = targetOf(commands, target.path)
      const dropped: string[] = []
      if (!command || !targetWords(command, loose, target, dropped) || !dropped.length) {
        return ''
      }
      const them = dropped.length === 1 ? 'it' : 'them'
      return ` "${commandLine(command.path)}" takes no ${dropped.join(', ')}; the next command leaves ${them} out.`
    })
    .join('')
}

function usageRedirect(guess: readonly string[], message: string, next: readonly string[]) {
  return new CliError(
    'cli.usage',
    2,
    `"opencove ${guess.join(' ')}" is not a command. ${message} Nothing was changed.`,
    next[0]?.endsWith(' --help') ? 'The next command shows its options.' : undefined,
    undefined,
    undefined,
    [...new Set(next)],
  )
}

/**
 * The commands of a group when each is named after the kind of target it takes ("canvas focus
 * node", "canvas focus space"); none for any other group.
 */
function targetKinds(commands: readonly Command[], group: readonly string[]): string[] {
  const children = commands.filter(
    c => c.path.length === group.length + 1 && group.every((word, i) => c.path[i] === word),
  )
  const kinds = children.map(c => c.path[group.length])
  return group.length && children.every((c, i) => c.options?.[kinds[i]]?.selector) ? kinds : []
}

/**
 * The kind a group of target kinds was meant with, when its first word is one letter from a kind
 * ("nod") or names a kind of node ("note" for node), and exactly one target word follows.
 */
function kindTypo(
  commands: readonly Command[],
  group: readonly string[],
  rest: readonly string[],
): string | undefined {
  const kinds = rest.length === 2 ? targetKinds(commands, group) : []
  const [typed] = rest
  return (
    kinds.find(kind => editDistance(typed, kind) === 1) ??
    (kinds.includes('node') && (MANAGED_CANVAS_NODE_KINDS as readonly string[]).includes(typed)
      ? 'node'
      : undefined)
  )
}

/** A redirect's sentence continuing the rule after its colon. */
function continued(message: string): string {
  return message.replace(/^[A-Z](?=[a-z])/, letter => letter.toLowerCase())
}

/** Nouns a bare verb is tried under first, in this order; every window is a node. */
const bareVerbNouns = ['node', 'agent', 'terminal', 'task', 'note', 'space']

/**
 * A verb typed without its noun ("get Progress", "wait Helper"): the commands and redirects it
 * names under each noun. "node <verb>" alone when it is a command; when it is only another name
 * for one ("read" for "node get"), the nouns that have the verb itself answer beside it
 * ("agent read", "terminal read"); otherwise one answer per noun.
 */
function bareVerbAnswers(
  commands: readonly Command[],
  words: readonly string[],
): { noun: string; real: boolean; message: string; targets: readonly RedirectTarget[] }[] {
  const verb = words[0]
  if (!verb || knownGroupDepth(commands, words) > 0 || nounOf(commands, verb)) {
    return []
  }
  const nouns = [...new Set(commands.filter(c => c.path.length > 1).map(c => c.path[0]))]
  const answersUnder = (candidates: readonly string[]) =>
    candidates.flatMap(noun => {
      const path = [noun, verb]
      const command = commands.find(c => c.path.join(' ') === path.join(' '))
      if (command) {
        return [
          {
            noun,
            real: true,
            message: `the command is "${commandLine(path)}".`,
            targets: [{ path, ...positionalSelector(command) }],
          },
        ]
      }
      const match = redirectFor(commands, [...path, ...words.slice(1)])
      if (match?.guess.length === 2) {
        return [
          {
            noun,
            real: false,
            message: continued(match.redirect.message),
            targets: match.redirect.targets,
          },
        ]
      }
      if (knownGroupDepth(commands, path) === 2) {
        return [
          {
            noun,
            real: true,
            message: `"${commandLine(path)}" needs one more word: ${groupChildren(commands, path).sort().join(', ')}.`,
            targets: [{ path }],
          },
        ]
      }
      return []
    })
  // The other nouns (plugin install, settings reset) answer only when none of these does.
  const preferred = answersUnder(bareVerbNouns.filter(noun => nouns.includes(noun)))
  const answers = preferred.length
    ? preferred
    : answersUnder(nouns.filter(noun => !bareVerbNouns.includes(noun)))
  const [first, ...others] = answers
  if (first?.noun !== 'node') {
    return answers
  }
  return first.real ? [first] : [first, ...others.filter(answer => answer.real)]
}

/**
 * The error for words that name no command: the same words in "<noun> <verb>" order, a curated
 * redirect when the intent exists under another name, the missing verb of a known group, or the
 * unknown word with its siblings.
 */
export function unknownCommandError(
  commands: readonly Command[],
  words: readonly string[],
  args: (pathLength: number) => LooseArgs,
  globalNames: ReadonlySet<string>,
): CliError {
  const reordered = reorderedGuess(commands, words)
  if (reordered) {
    const command = resolveCommandPath(commands, reordered.words)
    const match = redirectFor(commands, reordered.words)
    const length = command?.path.length ?? match?.guess.length ?? 2
    const guess = words.slice(0, length)
    if (command) {
      return redirectError(
        commands,
        guess,
        `${reordered.rule} the command is "${commandLine(command.path)}".`,
        [{ path: command.path, ...positionalSelector(command) }],
        args(length),
      )
    }
    if (match) {
      return redirectError(
        commands,
        guess,
        `${reordered.rule} ${continued(match.redirect.message)}`,
        match.redirect.targets,
        args(length),
        match.redirect.answer,
      )
    }
    const group = reordered.words.slice(0, 2)
    return redirectError(
      commands,
      guess,
      `${reordered.rule} "${commandLine(group)}" needs one more word: ${groupChildren(commands, group).sort().join(', ')}.`,
      [{ path: group }],
      args(length),
    )
  }
  const match = redirectFor(commands, words)
  if (match) {
    return redirectError(
      commands,
      match.guess,
      match.redirect.message,
      match.redirect.targets,
      args(match.guess.length),
      match.redirect.answer,
    )
  }
  const answers = bareVerbAnswers(commands, words)
  if (answers.length) {
    const loose = args(1)
    const lines = answers.map(answer =>
      nextLines(commands, ofKind(commands, answer.targets, answer.noun, loose), loose),
    )
    // Two nouns whose answers build the same commands are one answer.
    const distinct = answers.filter(
      (_, i) => !lines.slice(0, i).some(seen => seen.join('\n') === lines[i].join('\n')),
    )
    const message =
      distinct.length === 1
        ? distinct[0].message
        : `${distinct
            .map(answer => {
              // "restart": the node verb's answer is "agent restart", labelled agents.
              const noun = answer.targets[0].path[0] ?? answer.noun
              return `${pluralOf(noun) ?? noun}: "${commandLine(answer.targets[0].path)}"`
            })
            .join('; ')}.`
    return usageRedirect(
      words.slice(0, 1),
      `${verbFirstRule} ${message}`,
      distinct.flatMap(answer => lines[answers.indexOf(answer)]),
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
    const named = commands.some(c => c.wordRequired && commandLine(c.path) === groupLine)
    return new CliError(
      'cli.usage',
      2,
      `"${groupLine}" needs ${named ? 'a node or Space name, or ' : ''}a command: ${[...children].sort().join(', ')}.`,
      'The last next command says what each one does.',
      undefined,
      undefined,
      [...complete, `${groupLine} --help`],
    )
  }
  const typo = kindTypo(commands, group, words.slice(depth))
  if (typo) {
    // "canvas focus nod Docs": the kind misspelled (or a node's own kind), then the target.
    return new CliError(
      'cli.usage',
      2,
      `"${groupLine} ${words[depth]}" is not a command: the kind is "${typo}". Nothing was changed.`,
      undefined,
      undefined,
      undefined,
      nextLines(commands, [{ path: [...group, typo], from: { [typo]: [0] } }], args(depth + 1)),
    )
  }
  const nearest = nearestCommand(commands, words, depth)
  const kinds = nearest || words.length !== depth + 1 ? [] : targetKinds(commands, group)
  if (kinds.length) {
    // "canvas focus Docs": the word is the target, and which kind it is is not guessed.
    const targets = kinds.map(kind => ({ path: [...group, kind], from: { [kind]: [0] } }))
    return new CliError(
      'cli.usage',
      2,
      `"${groupLine}" takes the kind of target next: ${kinds.join(' or ')}. Nothing was changed.`,
      undefined,
      undefined,
      undefined,
      nextLines(commands, targets, args(depth)),
    )
  }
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

/** A guessed line that names exactly one command, run as that command. */
export interface GuessedCommand {
  /** The argv the command runs with. */
  argv: string[]
  path: readonly string[]
  /** The words the caller typed for the command. */
  typed: readonly string[]
}

/**
 * A guess may run only a command that provably reads, so a wrong guess costs nothing: its one
 * operation is a query, or it has none and declares `readOnly`. Never the default: "api call"
 * has no operation of its own and sends any operation, writes included.
 */
export function guessMayRun(command: Command): boolean {
  if (command.mutation || command.stream || command.path[0] === 'events') {
    return false
  }
  return command.operation !== undefined
    ? getControlSurfaceOperation(command.operation)?.kind === 'query'
    : command.readOnly === true
}

/**
 * The one command a line that names no command means, when running it can change nothing: a
 * redirect or verb synonym whose single target only reads ("task show X" is "task get X"), or a
 * target-kind group whose option names the kind ("canvas focus --node X"). The rest of the line
 * must carry over as written. Anything else (a write, several candidates, words that do not
 * carry, a redirect whose message is the answer) is undefined and answered by unknownCommandError.
 */
export function guessedCommand(
  commands: readonly Command[],
  words: readonly string[],
  args: (pathLength: number) => LooseArgs,
  globalNames: ReadonlySet<string>,
): GuessedCommand | undefined {
  const single = (
    typed: readonly string[],
    targets: readonly RedirectTarget[],
    loose: LooseArgs,
  ): GuessedCommand | undefined => {
    const live = targets.filter(target => target.when?.(loose) ?? true)
    const command = live.length === 1 ? targetOf(commands, live[0].path) : undefined
    if (!command?.path.length || !guessMayRun(command)) {
      return undefined
    }
    const dropped: string[] = []
    const argv = targetWords(command, loose, live[0], dropped)
    // Never run with fewer options than typed: a dropped filter widens the read silently.
    return argv && !dropped.length ? { argv, path: command.path, typed } : undefined
  }
  const reordered = reorderedGuess(commands, words)
  if (reordered) {
    const command = resolveCommandPath(commands, reordered.words)
    const match = redirectFor(commands, reordered.words)
    const length = command?.path.length ?? match?.guess.length ?? 2
    const typed = words.slice(0, length)
    if (command) {
      return single(typed, [{ path: command.path, ...positionalSelector(command) }], args(length))
    }
    return match && !match.redirect.answer
      ? single(typed, match.redirect.targets, args(length))
      : undefined
  }
  const match = redirectFor(commands, words)
  if (match) {
    return match.redirect.answer
      ? undefined
      : single(match.guess, match.redirect.targets, args(match.guess.length))
  }
  const depth = knownGroupDepth(commands, words)
  const group = words.slice(0, depth)
  if (depth === 0 || depth !== words.length || !targetKinds(commands, group).length) {
    return undefined
  }
  // "canvas focus --node X": the option given names the kind, so the command is not a guess.
  const loose = args(depth)
  const given = [...Object.keys(loose.options), ...loose.negated].filter(
    name => !globalNames.has(name),
  )
  const kinds = targetKinds(commands, group).filter(kind => given.includes(kind))
  const command = kinds.length === 1 ? targetOf(commands, [...group, kinds[0]]) : undefined
  // canvas.focus moves a window's view; it writes no data, so the group runs it as a read.
  const argv = command && !command.mutation ? targetWords(command, loose, {}) : undefined
  return command && argv ? { argv, path: command.path, typed: group } : undefined
}
