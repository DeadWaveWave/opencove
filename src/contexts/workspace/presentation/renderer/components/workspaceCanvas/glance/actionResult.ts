import { MORE_ROWS, readTerminalStat } from './terminalStat'

/** "(No output)", "Running…" */
const NO_RESULT = /^\(.*\)$|…$/u
/** "Read 96 lines", "Found 3 files", "Received 24.3KB (200 OK)" */
const COUNTED = /^(?:read|found|listed|received|did|fetched|returned) (\d[\d.,]* ?\p{L}+)/iu
/** "Done (12 tool uses · 34.5k tokens · 1m 2s)" */
const DELEGATED = /^done \((\d+ [^·)]+?) *[·)]/iu
const CHANGED_FILES = /^(\d+ files?) changed\b/u

const DURATION = String.raw`(\d+(?:\.\d+)?) ?(ns|[µu]s|ms|s|m)`
/** "p95 frame 6.1ms": which of the measures, and its value. */
const MEASURE = new RegExp(String.raw`\b(p\d{2}|avg|mean|median)\b\D{0,16}${DURATION}\b`, 'iu')
/** "svg   1.38s": a row of a table that says how long one thing took. */
const TIMED_ROW = new RegExp(String.raw`^\S.*?\s{2,}${DURATION}$`, 'u')
const DURATIONS = new RegExp(String.raw`\d ?(?:ns|[µu]s|ms|s|m)\b`, 'gu')

/** Longer than this it is an output, not a result. */
const MAX_RESULT = 24
/**
 * Code, a script that starts, a path, a quote: the start of something longer. And how many tests
 * passed does not say whether one failed.
 */
const NOT_AN_ANSWER = /^[>$#{}[\]<>"'`|\\/.\-+=*]|[{([,;:]$|^\d+ passed\b/u

function readTimed(row: string): string | null {
  const measure = MEASURE.exec(row)
  if (measure) {
    return `${measure[1]} ${measure[2]}${measure[3]}`
  }
  const timed = TIMED_ROW.exec(row)
  return timed && row.match(DURATIONS)?.length === 1 ? `${timed[1]}${timed[2]}` : null
}

/**
 * What came out of an action, in as few words as stand beside it: from the first rows under it on
 * the agent's screen. Null for an output that has no such words.
 */
export function readActionResult(rows: readonly string[]): string | null {
  const first = rows.find(row => !MORE_ROWS.test(row))
  if (first === undefined || NO_RESULT.test(first)) {
    return null
  }
  const named =
    readTerminalStat(rows)?.text ??
    (COUNTED.exec(first) ?? DELEGATED.exec(first) ?? CHANGED_FILES.exec(first))?.[1] ??
    readTimed(first)
  if (named) {
    return named
  }
  const answer = first.replace(/^[✓✔√]\s+/u, '').replace(/[.。]$/u, '')
  return rows.length === 1 &&
    answer.length <= MAX_RESULT &&
    /[\p{L}\p{N}]/u.test(answer) &&
    !NOT_AN_ANSWER.test(answer)
    ? answer
    : null
}
