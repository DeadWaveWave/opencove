import type { Command } from './command'
import { usage } from './errors'
import { projectWideCommand } from '../commands/listScope'
import { primaryTarget } from './positionalTarget'
import { shellWord } from './shellWord'
import { editDistance } from './suggestions'

/** Option names agents reach for on another noun, and what they mean here. */
const crossNoun: Readonly<Record<string, readonly string[]>> = {
  name: ['title'],
  title: ['name'],
  text: ['prompt', 'message', 'requirement'],
  prompt: ['text', 'message', 'requirement'],
  message: ['text', 'prompt'],
  requirement: ['text', 'prompt'],
  dir: ['path', 'directory'],
  directory: ['path'],
  folder: ['path', 'directory'],
}
const confirmations = new Set(['force', 'yes', 'y'])

function declaredFor(name: string, declared: readonly string[], command?: Command): string[] {
  const candidates =
    name === 'id' && command ? [primaryTarget(command) ?? ''] : (crossNoun[name] ?? [])
  const known = candidates.filter(candidate => declared.includes(candidate))
  if (known.length) {
    return known
  }
  const prefixes = declared.filter(option => option.startsWith(name))
  if (prefixes.length) {
    return prefixes
  }
  return declared.filter(option => editDistance(name, option) <= (name.length > 4 ? 2 : 1))
}

/** The caller's command with one option token replaced (or removed), for "next". */
function corrected(argv: readonly string[], flag: string, replacement?: string) {
  const at = argv.findIndex(arg => arg === flag || arg.startsWith(`${flag}=`))
  if (at === -1) {
    return undefined
  }
  const words = [...argv]
  const inline = words[at].slice(flag.length)
  if (replacement) {
    words[at] = `${replacement}${inline}`
  } else {
    const valued = !inline && (words[at + 1] === 'true' || words[at + 1] === 'false')
    words.splice(at, valued ? 2 : 1)
  }
  return ['opencove', ...words.map(shellWord)].join(' ')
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
): never {
  const context = `"opencove${path.length ? ' ' + path.join(' ') : ''}"`
  const hint = 'The next command lists its options.'
  const help = [`opencove${path.length ? ' ' + path.join(' ') : ''} --help`]
  const name = flag.replace(/^--?/, '')
  if (flag === '--all' && command?.scopedList) {
    usage('Lists take no --all: they show every match in scope.', undefined, [
      projectWideCommand(argv, ['all']),
    ])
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
  const candidates = flag.startsWith('--') ? declaredFor(name, declared, command) : []
  if (candidates.length === 1) {
    const next = path.length ? corrected(argv, flag, `--${candidates[0]}`) : undefined
    usage(
      `Unknown option ${flag} for ${context}: use --${candidates[0]}.`,
      next ? 'The next command uses it.' : hint,
      next ? [next] : help,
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
