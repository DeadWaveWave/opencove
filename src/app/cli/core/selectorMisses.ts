import { CliError } from './errors'
import { shellWord } from './shellWord'
import { editDistance } from './suggestions'

/** What a not-found or ambiguous answer shows of a target: enough to pick it, nothing else. */
export interface CompactCandidate {
  id: string
  kind?: string
  title?: string
  name?: string
  /** The Space's name. */
  space?: string
  /** First line of a note, so same-titled notes can be told apart. */
  preview?: string
}

/**
 * How to repeat the caller's own command against a candidate: the selector word to replace,
 * the IDs to put in its place, and scope options to set (or drop, with null).
 */
export interface Retarget {
  option: string
  selector: string
  ids: readonly string[]
  /**
   * The matched target's title or name, when there is one match: the words after the selector
   * that complete it ("node delete Write docs" for "Write docs") leave the rebuilt command.
   */
  label?: string
  scope?: Readonly<Record<string, string | null>>
  /** Boolean flags the rebuilt command carries, such as --dry-run for a guessed write target. */
  flags?: readonly string[]
  /** Commands placed before the rebuilt ones (the read command of a guessed target). */
  lead?: readonly string[]
}

const retargets = new WeakMap<CliError, Retarget>()

/** Attach a retarget to a selector error; the run loop turns it into `next` from argv. */
export function withRetarget(error: CliError, retarget: Retarget): CliError {
  retargets.set(error, retarget)
  return error
}

/**
 * Near matches for a selector that matched nothing: titles/names within a small edit distance
 * or containing the word, then IDs starting with it. Diagnostics only, never a resolution.
 */
export function nearMatches<T extends { id: string; title?: string; name?: string }>(
  selector: string,
  candidates: readonly T[],
  limit = 5,
): T[] {
  const needle = selector.toLowerCase()
  const budget = Math.max(2, Math.floor(needle.length / 4))
  return candidates
    .map(candidate => {
      const label = (candidate.title ?? candidate.name ?? '').toLowerCase()
      let score: number | undefined
      if (label) {
        const distance = editDistance(needle, label)
        if (distance <= budget) {
          score = distance
        } else if (needle.length >= 3 && label.includes(needle)) {
          score = budget + 1
        }
      }
      if (score === undefined && needle.length >= 4 && candidate.id.startsWith(needle)) {
        score = budget + 2
      }
      return { candidate, label, score }
    })
    .filter(
      (item): item is { candidate: T; label: string; score: number } => item.score !== undefined,
    )
    .sort((a, b) => a.score - b.score || a.label.localeCompare(b.label))
    .slice(0, limit)
    .map(item => item.candidate)
}

/**
 * Rebuild argv in place: set `--option value` (replacing every spelling of it, inline or not),
 * or drop it with null. Words after `--` are never touched. isFlag: a boolean option, written
 * alone, followed by true|false, or negated (`--no-option`).
 */
export function setOption(
  words: string[],
  option: string,
  value: string | null,
  isFlag = false,
): void {
  const flag = `--${option}`
  let placed = false
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]
    if (word === '--') {
      break
    }
    if (isFlag && word === `--no-${option}`) {
      words.splice(index, 1)
      index -= 1
      continue
    }
    const inline = word.startsWith(`${flag}=`)
    if (word !== flag && !inline) {
      continue
    }
    const width = inline || (isFlag && !['true', 'false'].includes(words[index + 1] ?? '')) ? 1 : 2
    if (value === null || placed) {
      words.splice(index, width)
      index -= 1
      continue
    }
    words.splice(index, width, ...(inline ? [`${flag}=${value}`] : [flag, value]))
    placed = true
  }
  if (!placed && value !== null) {
    const end = words.indexOf('--')
    words.splice(end === -1 ? words.length : end, 0, flag, value)
  }
}

/**
 * How many words right after the selector complete the matched title: a title written without
 * quotes ("node delete Write docs --dry-run"). Options and words after `--` are never counted.
 */
function titleWordsAfter(
  words: readonly string[],
  index: number,
  retarget: Pick<Retarget, 'selector' | 'label'>,
): number {
  const label = retarget.label?.toLowerCase()
  if (!label) {
    return 0
  }
  let title = retarget.selector.toLowerCase()
  for (let count = 1; index + count < words.length; count += 1) {
    const word = words[index + count]
    if (word.startsWith('-')) {
      break
    }
    title += ` ${word.toLowerCase()}`
    if (title === label) {
      return count
    }
    if (!label.startsWith(`${title} `)) {
      break
    }
  }
  return 0
}

/**
 * The caller's own command with one selector word replaced by an ID, or undefined when the word
 * cannot be located without guessing (it appears twice and not right after its option).
 */
export function retargetedCommand(
  argv: readonly string[],
  retarget: Omit<Retarget, 'ids' | 'lead'>,
  id: string,
): string | undefined {
  const words = [...argv]
  const flag = `--${retarget.option}`
  const hits = words.flatMap((word, index) =>
    word === retarget.selector || word === `${flag}=${retarget.selector}` ? [index] : [],
  )
  const flagged = hits.filter(index => words[index - 1] === flag || words[index].startsWith(flag))
  const index = hits.length === 1 ? hits[0] : flagged.length === 1 ? flagged[0] : undefined
  if (index === undefined) {
    return undefined
  }
  words[index] = words[index].startsWith(`${flag}=`) ? `${flag}=${id}` : id
  words.splice(index + 1, titleWordsAfter(words, index, retarget))
  for (const [option, value] of Object.entries(retarget.scope ?? {})) {
    setOption(words, option, value)
  }
  for (const extra of retarget.flags ?? []) {
    if (!words.includes(extra)) {
      const end = words.indexOf('--')
      words.splice(end === -1 ? words.length : end, 0, extra)
    }
  }
  return ['opencove', ...words.map(shellWord)].join(' ')
}

/**
 * Put the caller's own command, once per candidate ID (at most 3), first in `next`, after any
 * lead commands.
 */
export function withSelectorNext(error: CliError, argv: readonly string[]): CliError {
  const retarget = retargets.get(error)
  if (!retarget) {
    return error
  }
  const commands = retarget.ids
    .slice(0, 3)
    .map(id => retargetedCommand(argv, retarget, id))
    .filter((command): command is string => command !== undefined)
  if (!commands.length && !retarget.lead?.length) {
    return error
  }
  error.next = [...new Set([...(retarget.lead ?? []), ...commands, ...(error.next ?? [])])]
  return error
}
