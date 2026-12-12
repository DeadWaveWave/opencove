import { commandLine } from './shellWord'

/**
 * Words people use for a choice, by the choice they mean. A synonym applies only where its target
 * is one of the option's choices, so the task status words never correct another enum.
 */
const CHOICE_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  doing: ['in_progress', 'inprogress', 'wip', 'started', 'active', 'working'],
  done: ['complete', 'completed', 'finished', 'closed'],
  todo: ['open', 'pending', 'new', 'backlog'],
  ai_done: ['review', 'needs_review', 'in_review'],
}

/** A value without case or separators: `AI-DONE`, `ai done` and `ai_done` are one word. */
const spelling = (value: string) => value.toLowerCase().replace(/[\s_-]/g, '')

/** The one choice a wrong value means, or undefined. A write never runs it: it goes in `next`. */
export function choiceCorrection(value: string, choices: readonly string[]): string | undefined {
  const same = choices.filter(choice => spelling(choice) === spelling(value))
  if (same.length === 1) {
    return same[0]
  }
  const meant = choices.filter(choice =>
    (CHOICE_SYNONYMS[choice] ?? []).some(synonym => spelling(synonym) === spelling(value)),
  )
  return meant.length === 1 ? meant[0] : undefined
}

/**
 * The caller's command with the wrong value of `--<key>` replaced (`--key v` or `--key=v`): the
 * occurrence that holds `received`, so `--kind note --kind nots` corrects the second.
 */
export function withChoice(
  argv: readonly string[],
  key: string,
  received: string,
  value: string,
): string[] | undefined {
  const flag = `--${key}`
  const at = argv.findIndex(
    (arg, index) => (arg === flag && argv[index + 1] === received) || arg === `${flag}=${received}`,
  )
  if (at === -1) {
    return undefined
  }
  const words = [...argv]
  words.splice(
    at,
    argv[at] === flag ? 2 : 1,
    ...(argv[at] === flag ? [flag, value] : [`${flag}=${value}`]),
  )
  return words
}

/** A corrected command and what was corrected (`use --color`, `"wip" is "doing"`). */
export interface Correction {
  words: readonly string[]
  note: string
}
const corrections = new WeakMap<object, Correction>()

/** Throw what `fail` throws, remembering the correction it offers in `next`. */
export function correcting(correction: Correction | undefined, fail: () => never): never {
  try {
    return fail()
  } catch (error) {
    if (correction && error && typeof error === 'object') {
      corrections.set(error, correction)
    }
    throw error
  }
}

export function correctionOf(error: unknown): Correction | undefined {
  return error && typeof error === 'object' ? corrections.get(error) : undefined
}

/** The `opencove` command these words make, quoted once by the shared builder. */
export const opencoveLine = (words: readonly string[]) => commandLine('opencove', ...words)
