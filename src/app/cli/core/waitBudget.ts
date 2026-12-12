import { callerWords } from './callerWords'
import { correcting, opencoveLine, withChoice } from './choiceCorrections'
import { usage } from './errors'
import { quotedText } from './visibleText'

/** The one floor of every wait budget. A bare number meant as seconds lands under it. */
export const WAIT_BUDGET_MIN_MS = 250
const WAIT_BUDGET_MAX_MS = 2147483647
const DURATION_FORMS = 'a number with ms, s or m, e.g. 30s or 2m; a bare number is milliseconds'

const always = () => true
const waiting = (o: Record<string, unknown>) => Boolean(o.wait)
const waitingOrUntil = (o: Record<string, unknown>) => Boolean(o.wait) || o.until !== undefined
/**
 * When `--timeout` of a command is how long it waits. Every command with a `--timeout` of its own
 * is listed here or, with its reason, in the spec that enumerates them.
 */
const WAIT_BUDGETS: Readonly<Record<string, (o: Record<string, unknown>) => boolean>> = {
  'agent wait': always,
  events: always,
  'terminal wait': always,
  // Without --wait, agent prompt's --timeout is the delivery timeout, valid from 1ms.
  'agent prompt': waiting,
  'agent delivery': waiting,
  'task run': waiting,
  'node create agent': waiting,
  'terminal run': waitingOrUntil,
  'terminal restart': waitingOrUntil,
  'terminal send': o => o.until !== undefined,
}

export function waitBudgetGiven(path: readonly string[], options: Record<string, unknown>) {
  return options.timeout !== undefined && Boolean(WAIT_BUDGETS[path.join(' ')]?.(options))
}

/** A budget in the unit a person reads: 300ms, 1.5s, 90s, 2m. */
export function durationText(ms: number): string {
  if (ms < 1000) {
    return `${ms}ms`
  }
  return ms % 60_000 === 0 ? `${ms / 60_000}m` : `${Number((ms / 1000).toFixed(3))}s`
}

const shown = (text: string) => (/^[\w.+-]+$/.test(text) ? text : quotedText(text))

/**
 * Refuse a wait budget under the floor or over the maximum before anything starts. A bare number
 * is milliseconds; the caller's command with that number in seconds is offered when it parses.
 */
export function checkWaitBudget(
  argv: readonly string[],
  path: readonly string[],
  options: Record<string, unknown>,
  received: unknown,
): void {
  if (options.help || !waitBudgetGiven(path, options)) {
    return
  }
  const ms = Number(options.timeout)
  const text = String(received)
  if (ms < WAIT_BUDGET_MIN_MS) {
    if (!/^\d+(?:\.\d+)?$/.test(text)) {
      usage(`--timeout ${shown(text)} is under the ${WAIT_BUDGET_MIN_MS}ms minimum.`)
    }
    const seconds = Number(text)
    // The number as seconds is offered only when it is a budget this check accepts.
    const fits =
      Number.isSafeInteger(seconds * 1000) &&
      seconds * 1000 >= WAIT_BUDGET_MIN_MS &&
      seconds * 1000 <= WAIT_BUDGET_MAX_MS
    const units = [`${text}s`, ...(seconds % 60 === 0 ? [`${seconds / 60}m`] : [])]
    const message = `--timeout ${text} is ${text} milliseconds, under the ${WAIT_BUDGET_MIN_MS}ms minimum.${fits ? ` With a unit: ${units.join(', ')}.` : ''}`
    const words = fits ? withChoice(callerWords(argv), 'timeout', text, `${text}s`) : undefined
    if (words) {
      correcting({ words, note: `use --timeout ${text}s` }, () =>
        usage(message, 'The next command is yours with that value.', [opencoveLine(words)]),
      )
    }
    usage(message)
  }
  if (!Number.isSafeInteger(ms) || ms > WAIT_BUDGET_MAX_MS) {
    usage(
      `--timeout ${shown(text)} is not whole milliseconds up to ${WAIT_BUDGET_MAX_MS}ms (about 24 days).`,
    )
  }
}

/** `2min` is `2m`, `90sec` is `90s`, `1h` is `60m`: the canonical form of a spelled unit. */
function canonicalDuration(text: string): string | undefined {
  const spelled = /^(\d+(?:\.\d+)?)\s*(sec|secs|seconds?|min|mins|minutes?|h|hr|hrs|hours?)$/i.exec(
    text.trim(),
  )
  if (!spelled) {
    return undefined
  }
  const unit = spelled[2].toLowerCase()
  if (unit.startsWith('h')) {
    const minutes = Number(spelled[1]) * 60
    return Number.isInteger(minutes) ? `${minutes}m` : undefined
  }
  return `${spelled[1]}${unit.startsWith('s') ? 's' : 'm'}`
}

/** A duration option whose value is no duration: name the forms that work, and offer one. */
export function notADuration(
  argv: readonly string[],
  key: string,
  received: string,
  message = `--${key} ${shown(received)} is not a duration: use ${DURATION_FORMS}.`,
  hint?: string,
): never {
  const meant = canonicalDuration(received)
  const words = meant ? withChoice(callerWords(argv), key, received, meant) : undefined
  if (meant && words) {
    correcting({ words, note: `${shown(received)} is ${meant}` }, () =>
      usage(message, hint ?? 'The next command is yours with that value.', [opencoveLine(words)]),
    )
  }
  return usage(message, hint)
}
