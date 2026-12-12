import { CliError } from './errors'
import { setOption } from './selectorMisses'
import { shellWord } from './shellWord'

/** Options that name the container of a created node. */
const containerOptions = ['space', 'space-name', 'root-canvas', 'near', 'worker', 'in']

function given(words: readonly string[], option: string): boolean {
  const end = words.indexOf('--')
  return (end === -1 ? words : words.slice(0, end)).some(
    word => word === `--${option}` || word.startsWith(`--${option}=`),
  )
}

function withFlag(words: readonly string[], flag: string): string[] {
  if (words.includes(flag)) {
    return [...words]
  }
  const copy = [...words]
  const end = copy.indexOf('--')
  copy.splice(end === -1 ? copy.length : end, 0, flag)
  return copy
}

const line = (words: readonly string[]) => ['opencove', ...words.map(shellWord)].join(' ')

/**
 * A create refused by the layout guard: the Worker sends facts (details.reason, the Space and
 * blocking node involved) and no command, since the node does not exist. The CLI, which alone
 * knows the caller's words, offers them again: without --x/--y (automatic placement always finds
 * a free slot), in the Space the coordinates pointed into when the caller named no container,
 * and last, for an overlap between sibling Spaces only, with --allow-overlap.
 */
export function withRefusedCreateNext(error: CliError, argv: readonly string[]): CliError {
  const details = error.details as { reason?: unknown; space?: { id?: unknown } } | undefined
  if (
    (error.code !== 'layout.would_overlap' && error.code !== 'common.invalid_input') ||
    typeof details?.reason !== 'string' ||
    !(given(argv, 'x') || given(argv, 'y') || given(argv, 'frame'))
  ) {
    return error
  }
  const placed = [...argv]
  for (const option of ['x', 'y', 'frame']) {
    setOption(placed, option, null)
  }
  const next = [line(placed)]
  const spaceId = details.space?.id
  if (
    details.reason === 'inside_other_space' &&
    typeof spaceId === 'string' &&
    !containerOptions.some(option => given(argv, option))
  ) {
    const inside = [...placed]
    setOption(inside, 'space', spaceId)
    next.push(line(inside))
  }
  // Only an overlap between sibling Spaces can be waived; membership by coordinates never is.
  if (details.reason === 'sibling_space_overlap' && !given(argv, 'allow-overlap')) {
    next.push(line(withFlag(argv, '--allow-overlap')))
  }
  return new CliError(
    error.code,
    error.exitCode,
    error.message,
    'The first next command places it automatically.',
    error.details,
    error.debugMessage,
    [...new Set(next)],
  )
}
