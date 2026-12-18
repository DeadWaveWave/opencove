import type { CliIo } from './io'
import type { Command } from './command'
import { usage } from './errors'
import { projectWideCommand } from '../commands/listScope'
import { primaryTarget } from './positionalTarget'
import { editDistance } from './suggestions'
import { opencoveLine, correcting } from './choiceCorrections'
import { offersOutputForm, type OutputForm } from './outputForms'

/** Option names agents reach for on another noun, and what they mean here. */
const crossNoun: Readonly<Record<string, readonly string[]>> = {
  name: ['title'],
  title: ['name'],
  text: ['prompt', 'message', 'requirement', 'content'],
  prompt: ['text', 'message', 'requirement'],
  message: ['text', 'prompt'],
  requirement: ['text', 'prompt'],
  content: ['text', 'requirement', 'prompt'],
  body: ['text', 'requirement', 'prompt'],
  description: ['requirement', 'text'],
  msg: ['message', 'text', 'prompt'],
  dir: ['path', 'directory'],
  directory: ['path'],
  folder: ['path', 'directory'],
  cwd: ['directory', 'path'],
  // The filter is --state on nodes, agents and terminals and --status on tasks.
  state: ['status'],
  status: ['state'],
  colour: ['color'],
  // The read field is labelColor and people say "a red label".
  label: ['color'],
  'label-color': ['color'],
  'label-colour': ['color'],
  cmd: ['command'],
  dest: ['to'],
  destination: ['to'],
  into: ['to'],
  // A kind's own name for a node target, used on a command whose target is --node.
  task: ['node'],
  note: ['node'],
  agent: ['node'],
  terminal: ['node'],
  website: ['node'],
}
const confirmations = new Set(['force', 'yes', 'y'])
/** An output form written as a flag of its own; the form is a value of -o. */
const outputFlags: Readonly<Record<string, OutputForm>> = {
  text: 'text',
  plain: 'text',
  raw: 'text',
  table: 'table',
}
/**
 * An option agents expect of a command that works another way: the fact, and the command that
 * does what the option asked for.
 */
const optionFacts: Readonly<
  Record<string, Readonly<Record<string, readonly [fact: string, next: string]>>>
> = {
  'terminal run': {
    node: [
      'it always starts a new terminal; "opencove terminal send" types into one you started',
      'opencove terminal send --help',
    ],
  },
  'space list': {
    git: [
      '"opencove worktree list" shows the branch of every Space; "opencove space get --git" shows one Space\'s changes',
      'opencove worktree list',
    ],
  },
}
/** Options that mean another option with a value on one command (--mine: "made by me"). */
const impliedOptions: Readonly<
  Record<string, Readonly<Record<string, readonly [string, string]>>>
> = { 'activity list': { mine: ['node', '@self'] } }

function declaredFor(name: string, declared: readonly string[], command?: Command): string[] {
  const candidates =
    name === 'id' && command ? [primaryTarget(command) ?? ''] : (crossNoun[name] ?? [])
  const known = candidates.filter(candidate => declared.includes(candidate))
  if (known.length) {
    return known
  }
  // The name of an output form is never taken for an option spelt like it: "--table false" does
  // not filter by title, and "--table x" on a command without tables does not rename anything.
  if (Object.hasOwn(outputFlags, name)) {
    return []
  }
  const prefixes = declared.filter(option => option.startsWith(name))
  if (prefixes.length) {
    return prefixes
  }
  return declared.filter(option => editDistance(name, option) <= (name.length > 4 ? 2 : 1))
}

/**
 * The caller's command with one option token replaced (or removed), for "next". A replacement
 * with a value (`--node @self`) replaces a flag together with its true|false word.
 */
function corrected(argv: readonly string[], flag: string, replacement?: string, value?: string) {
  const words = correctedWords(argv, flag, replacement, value)
  return words && opencoveLine(words)
}

function correctedWords(
  argv: readonly string[],
  flag: string,
  replacement?: string,
  value?: string,
): string[] | undefined {
  const at = argv.findIndex(arg => arg === flag || arg.startsWith(`${flag}=`))
  if (at === -1) {
    return undefined
  }
  const words = [...argv]
  const inline = words[at].slice(flag.length)
  if (replacement && value === undefined) {
    words[at] = `${replacement}${inline}`
  } else {
    const valued = !inline && (words[at + 1] === 'true' || words[at + 1] === 'false')
    words.splice(at, valued ? 2 : 1, ...(replacement ? [replacement, value!] : []))
  }
  return words
}

/** The forms the caller's own -o names: "-o json", "--output=json", "-ojson". */
function ownOutputForms(argv: readonly string[]): string[] {
  return argv.flatMap((arg, index) => {
    const attached = /^(?:-o|--output)=(.*)$/.exec(arg) ?? /^-o(\w.*)$/.exec(arg)
    return attached
      ? [attached[1]]
      : arg === '-o' || arg === '--output'
        ? [argv[index + 1] ?? '']
        : []
  })
}

/** The value written with an option: after `=`, or the next word when it is not an option. */
function valueOf(argv: readonly string[], flag: string): string | undefined {
  const at = argv.findIndex(arg => arg === flag || arg.startsWith(`${flag}=`))
  if (at === -1) {
    return undefined
  }
  if (argv[at] !== flag) {
    return argv[at].slice(flag.length + 1)
  }
  const following = argv[at + 1]
  return following === undefined || following.startsWith('-') ? undefined : following
}

/**
 * The usage error for an option this command does not declare: the declared option it most
 * likely means, with the corrected command, or that there is no confirmation to skip.
 */
export function unknownOptionError(
  flag: string,
  argv: readonly string[],
  declared: readonly string[],
  path: readonly string[],
  command?: Command,
  env: CliIo['env'] = {},
): never {
  const context = `"opencove${path.length ? ' ' + path.join(' ') : ''}"`
  const hint = 'The next command lists its options.'
  const help = [`opencove${path.length ? ' ' + path.join(' ') : ''} --help`]
  const name = flag.replace(/^--?/, '')
  if (flag === '--all' && command?.scopedList) {
    usage('Lists take no --all: they show every match in scope.', undefined, [
      // Inside OpenCove the caller's project is @self; outside, the project is not known yet.
      projectWideCommand(argv, ['all'], env.OPENCOVE_ENV === '1' ? '@self' : null),
    ])
  }
  if (path.length && name === 'dry-run') {
    // Agents assume a preview everywhere: say which commands have one, never send the rest.
    usage(
      `${context} has no dry run. Nothing was sent.`,
      'The next command lists every command that takes --dry-run.',
      ['opencove help dry-run'],
    )
  }
  if (path.length && confirmations.has(name)) {
    const next = corrected(argv, flag)
    usage(
      `Unknown option ${flag} for ${context}: there is no confirmation prompt, so there is nothing to skip.`,
      declared.includes('dry-run')
        ? 'Run it without the flag; add --dry-run first to preview what it would change.'
        : next
          ? 'Run it without the flag.'
          : `Run it without the flag. ${hint}`,
      next ? [next] : help,
    )
  }
  const implied = impliedOptions[path.join(' ')]?.[name]
  // @self exists only inside OpenCove, and "--mine false" asks for the opposite.
  if (
    implied &&
    declared.includes(implied[0]) &&
    (implied[1] !== '@self' || env.OPENCOVE_ENV === '1') &&
    valueOf(argv, flag) !== 'false'
  ) {
    const next = corrected(argv, flag, `--${implied[0]}`, implied[1])
    usage(
      `Unknown option ${flag} for ${context}: use --${implied.join(' ')}.`,
      next ? 'The next command uses it.' : hint,
      next ? [next] : help,
    )
  }
  const fact = optionFacts[path.join(' ')]?.[name]
  if (fact && flag.startsWith('--')) {
    usage(`Unknown option ${flag} for ${context}: ${fact[0]}.`, undefined, [fact[1]])
  }
  const candidates = flag.startsWith('--') ? declaredFor(name, declared, command) : []
  const value = valueOf(argv, flag)
  const form = Object.hasOwn(outputFlags, name) ? outputFlags[name] : undefined
  // Asked before the near options: --table is two letters from --title and means neither. A
  // word after --text is content the caller is giving, and "false" asks for the opposite.
  if (
    form &&
    flag.startsWith('--') &&
    offersOutputForm(command?.render, form) &&
    value !== 'false' &&
    (name !== 'text' || value === undefined)
  ) {
    // Beside an -o of the caller's own, which form was meant is theirs to say, unless it names
    // this same form: then the flag only repeats it and is dropped. A value attached to the
    // flag (--text=…) is theirs too, and a corrected command would drop it.
    const attached = argv.some(arg => arg.startsWith(`${flag}=`))
    const own = ownOutputForms(argv)
    const words = attached
      ? undefined
      : own.length === 0
        ? correctedWords(argv, flag, '-o', form)
        : own.every(given => given === form)
          ? correctedWords(argv, flag)
          : undefined
    const note = `use -o ${form}`
    correcting(words && { words, note }, () =>
      usage(
        `Unknown option ${flag} for ${context}: ${note}.`,
        words ? 'The next command uses it.' : hint,
        words ? [opencoveLine(words)] : help,
      ),
    )
  }
  // Among several near options, a value from one's fixed list says which was meant.
  const holding = candidates.filter(candidate => {
    const choices = command?.options?.[candidate]?.choices
    return value !== undefined && Array.isArray(choices) && choices.includes(value)
  })
  const meant = candidates.length === 1 ? candidates : holding.length === 1 ? holding : []
  if (meant.length) {
    const words = path.length ? correctedWords(argv, flag, `--${meant[0]}`) : undefined
    const note = `use --${meant[0]}`
    correcting(words && { words, note }, () =>
      usage(
        `Unknown option ${flag} for ${context}: ${note}.`,
        words ? 'The next command uses it.' : hint,
        words ? [opencoveLine(words)] : help,
      ),
    )
  }
  usage(
    `Unknown option ${flag} for ${context}.`,
    candidates.length
      ? `Did you mean ${candidates.map(c => `--${c}`).join(' or ')}? ${hint}`
      : hint,
    help,
  )
}
