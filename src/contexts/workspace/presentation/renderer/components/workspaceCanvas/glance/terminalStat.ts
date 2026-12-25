import type { TerminalScreenDigest } from '../../terminalNode/terminalScreenDigest'

/** The one fact the last output of a terminal comes down to. */
export interface TerminalStat {
  kind: 'tests' | 'port' | 'exit' | 'error' | 'time'
  /** As short as the program says it: "128 passed", "1 failed", ":5173", "exit 2", "1.24s". */
  text: string
  tone: 'good' | 'bad' | null
}

/**
 * A line on which somebody, or a script, started a command: what stands above belongs to another
 * one. A line taken for one by mistake hides a fact, which is better than showing an old one.
 */
const COMMAND_STARTS = [
  /^\s*[$❯›»λ>]\s+\S/u,
  // The prompt of "oh my zsh", but not Vite's "➜  Local:   http://localhost:5173/".
  /^\s*➜\s+(?!\S*:|press\b)\S/u,
  /^(?:PS )?[a-z]:\\[^>]*>\s*\S/iu,
  // "dev@box:~/lumen$ ls", "~/dev/lumen main ❯ ls", "[dev@box lumen]$ ls", but not the title of a
  // Playwright test with a ">" in it.
  /^(?!.* › )\[?\S*[@~/\\][^$#%❯>]{0,80}(?:[$#❯>]|(?<!\d)%)\s+\S/u,
  // "lumen ❯ ls", "bash-5.2$ ls", "lumen git:(main) $ ls". A bare "# ls" may as well be a comment.
  /^\s*[\w.:+-]+(?: [\w./():-]+)?\s?(?:[$#❯]|(?<!\d)%)\s+\S/u,
]
/** The corner of a prompt's second row, a virtual environment "(venv)", and the time "[12:30]". */
const BEFORE_PROMPT = /^\s*(?:[╭╰┌└][─-]*\s*|\([\w. -]+\)\s*|\[[\d:]+\]\s*)+/u
/** Stopped by hand, or run again on the same screen. */
const STARTS_OVER = /\^C\s*$|^\s*RERUN\s|^File change detected\b/u

function startsOutput(line: string): boolean {
  const prompt = line.replace(BEFORE_PROMPT, '')
  return STARTS_OVER.test(line) || COMMAND_STARTS.some(pattern => pattern.test(prompt))
}

const bad = (kind: TerminalStat['kind'], text: string): TerminalStat => ({
  kind,
  text,
  tone: 'bad',
})
const good = (kind: TerminalStat['kind'], text: string): TerminalStat => ({
  kind,
  text,
  tone: 'good',
})

/** The newest line that has something to say. */
function newest<T>(lines: readonly string[], read: (line: string) => T | null): T | null {
  for (const line of lines.toReversed()) {
    const found = read(line)
    if (found !== null) {
      return found
    }
  }
  return null
}

const countOf = (text: string, word: string): number =>
  Number(new RegExp(`(\\d+) ${word}\\b`, 'u').exec(text)?.[1] ?? 0)

/** "Tests  2 failed | 126 passed (128)" of Vitest, "Tests: 2 failed, 126 passed, 128 total" of Jest. */
const SUMMARY =
  /^\s*(Tests|Test Files|Test Suites):?\s+((?:\d+ (?:failed|passed|skipped|todo|pending|expected fail)(?: \| |, |$|(?= \()))*)(?:(\d+) total| ?\((\d+)\)|(\d+) of \d+ total)$/u

interface Counts {
  failed: number
  passed: number
  /** The runner prints its counts while it runs: only at the end do they add up. */
  isDone: boolean
}

function readSummary(line: string, titles: readonly string[]): Counts | null {
  const [, title = '', parts = '', total, inBrackets] = SUMMARY.exec(line.trimEnd()) ?? []
  if (!titles.includes(title)) {
    return null
  }
  const sum = [...parts.matchAll(/\d+/gu)].reduce((all, [count]) => all + Number(count), 0)
  return {
    failed: countOf(parts, 'failed'),
    passed: countOf(parts, 'passed'),
    isDone: sum === Number(total ?? inBrackets ?? Number.NaN),
  }
}

function readVitestOrJest(lines: readonly string[]): TerminalStat | null {
  // Of several packages one that failed counts, whichever came last.
  const read = (titles: readonly string[]): Counts | null => {
    const counts = lines.flatMap(line => readSummary(line, titles) ?? [])
    return counts.findLast(({ failed }) => failed > 0) ?? counts.at(-1) ?? null
  }
  const tests = read(['Tests'])
  const files = read(['Test Files', 'Test Suites'])
  if (tests?.failed) {
    return bad('tests', `${tests.failed} failed`)
  }
  // A file that does not even load fails without a failed test.
  if (files?.failed) {
    return bad('tests', files.failed === 1 ? '1 file failed' : `${files.failed} files failed`)
  }
  return tests?.passed && tests.isDone && files?.isDone
    ? good('tests', `${tests.passed} passed`)
    : null
}

/** "==== 1 failed, 127 passed in 3.21s ====", and the same without its rule. */
const PYTEST =
  /^(?:=+ )?((?:\d+ (?:failed|passed|skipped|deselected|xfailed|xpassed|warnings?|errors?|rerun)(?:, | (?=in )))+)in [\d.]+s(?: \([\d:]+\))?(?: =+)?$/u

function readPytestLine(line: string): TerminalStat | null {
  const counts = PYTEST.exec(line.trim())?.[1]
  if (!counts) {
    return null
  }
  const [failed, errors, passed] = [
    countOf(counts, 'failed'),
    countOf(counts, 'errors?'),
    countOf(counts, 'passed'),
  ]
  return failed
    ? bad('tests', `${failed} failed`)
    : errors
      ? bad('tests', errors === 1 ? '1 error' : `${errors} errors`)
      : passed
        ? good('tests', `${passed} passed`)
        : null
}

function readPytest(lines: readonly string[]): TerminalStat | null {
  const results = lines.flatMap(line => readPytestLine(line) ?? [])
  return results.findLast(({ tone }) => tone === 'bad') ?? results.at(-1) ?? null
}

const IN_TIME = String.raw`\([\d.]+ ?(?:ms|s|m|h)\)`
/** "  2 failed" over the names of the tests and "  126 passed (12.3s)" at the end; or "✓ 9 passed". */
const PLAYWRIGHT_PASSED = new RegExp(
  String.raw`^\s*(?:[✓✔√] (\d+ passed)(?: ${IN_TIME})?|(\d+ passed) ${IN_TIME})$`,
  'u',
)
const MARKED_FAILED = new RegExp(String.raw`^\s*[✗✘×✖] ([1-9]\d* failed)(?: ${IN_TIME})?$`, 'u')
const PLAYWRIGHT_RUNS = /^\s*Running (\d+) tests? using\b/u
/** Between the failures and the passes: "  3 skipped", "  1 flaky" and the names of the tests. */
const PLAYWRIGHT_COUNT = /^\s*(\d+) (?:skipped|flaky)\s*$/u
const PLAYWRIGHT_NAME = /^\s*(?![✓✔√✗✘×✖x-] |ok )\S.*:\d+:\d+ › |──\s*$/u
/** "… +12 lines": the output goes on where an agent's screen does not show it. */
export const MORE_ROWS = /^\s*…\s*\+\d+/u

/**
 * The failures are listed above the passes, and their number scrolls away before them. None are
 * missing where the counts add up to all the tests, or where the list begins on the screen.
 */
function isListWhole(above: readonly string[], passed: number, isWhole: boolean): boolean {
  const start = above.findLastIndex(
    line => !PLAYWRIGHT_COUNT.test(line) && !PLAYWRIGHT_NAME.test(line),
  )
  const all = newest(above, line => PLAYWRIGHT_RUNS.exec(line)?.[1] ?? null)
  if (all !== null) {
    const others = above.slice(start + 1).map(line => Number(PLAYWRIGHT_COUNT.exec(line)?.[1] ?? 0))
    return others.reduce((sum, count) => sum + count, passed) === Number(all)
  }
  return start < 0 ? isWhole : !above.some(line => MORE_ROWS.test(line))
}

function readPlaywright(lines: readonly string[], isWhole: boolean): TerminalStat | null {
  // What moved the cursor may still stand before the count.
  const failed = lines.flatMap((line, index) =>
    lines[index + 1]?.includes(' › ')
      ? (/(?:^|\s)([1-9]\d* failed)\s*$/u.exec(line)?.[1] ?? [])
      : [],
  )
  const marked = newest(lines, line => MARKED_FAILED.exec(line.trimEnd()))
  const failure = failed.at(-1) ?? marked?.[1]
  if (failure) {
    return bad('tests', failure)
  }
  if (lines.some(line => /\b[1-9]\d* failed\b/u.test(line))) {
    return null
  }
  const at = lines.findLastIndex(line => PLAYWRIGHT_PASSED.test(line.trimEnd()))
  const [, ticked, listed] = PLAYWRIGHT_PASSED.exec(lines[at]?.trimEnd() ?? '') ?? []
  if (listed && !isListWhole(lines.slice(0, at), Number.parseInt(listed, 10), isWhole)) {
    return null
  }
  const text = ticked ?? listed
  return text ? good('tests', text) : null
}

const CARGO = /^test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed;/u

/** One result per binary: they are only a sum when the first of them is on the screen too. */
function readCargo(lines: readonly string[], isWhole: boolean): TerminalStat | null {
  const results = lines.flatMap(line => {
    const [, passed, failed] = CARGO.exec(line.trim()) ?? []
    return passed ? [{ passed: Number(passed), failed: Number(failed) }] : []
  })
  const failed = results.reduce((sum, result) => sum + result.failed, 0)
  if (failed > 0) {
    return bad('tests', `${failed} failed`)
  }
  const passed = results.reduce((sum, result) => sum + result.passed, 0)
  return passed > 0 && isWhole ? good('tests', `${passed} passed`) : null
}

/** "ok   example.com/calc   0.003s" for every package; how many tests that were it does not say. */
const GO = /^(ok|FAIL)\s+\S+\s+(?:\d+(?:\.\d+)?s|\(cached\)|\[[^\]]+\])/u

function readGo(lines: readonly string[], isOver: boolean): TerminalStat | null {
  const words = lines.flatMap(line => GO.exec(line.trim())?.[1] ?? [])
  // The package that failed may have scrolled away: a last "FAIL" alone still tells of it.
  if (words.includes('FAIL') || (words.length > 0 && lines.some(line => line.trim() === 'FAIL'))) {
    return bad('tests', 'FAIL')
  }
  return words.length > 0 && isOver ? good('tests', 'ok') : null
}

/** A run that broke off, or that failed outside of its tests: what passed is not its result. */
const BROKE_OFF =
  /^\s*\d+ (?:interrupted|did not run)\s*$|\bnot a part of any test\b|\bKeyboardInterrupt\b/u

/** What the lines quote or expect is not what happened. */
const NOT_A_RESULT = /^\s*[✓✔√✗✘×✖]|\b(?:expect(?:s|ed)?|should|if|when|unless)\b/iu
/** At the end of its line. In the middle of a sentence it is only talked about. */
const EXIT = /\bexit(?:ed)?(?: with)?(?: exit)? (?:code|status):? (\d{1,3})[.)\]]*\s*$/iu
/** Ended by Ctrl+C or by whoever started it, which is no failure. */
const STOPPED = new Set(['130', '143'])

function readExit(line: string): TerminalStat | null {
  const code = NOT_A_RESULT.test(line) ? undefined : EXIT.exec(line)?.[1]
  if (code === undefined || STOPPED.has(code)) {
    return null
  }
  return Number(code) === 0 ? good('exit', 'exit 0') : bad('exit', `exit ${Number(code)}`)
}

/** Behind the place it was found at, or alone: "src/a.ts(3,1): error TS2345: …". */
const TYPE_ERROR = /^(?:(?![✓✔√✗✘×✖])\S.*(?:\(\d+,\d+\):|:\d+:\d+ -) )?error (TS\d{4,5}):/u

/** Of tsc and oxlint, Vitest, cargo, Vite and Next, in this order. */
function readError(line: string): TerminalStat | null {
  const text = line.trim()
  const warnings = /^Found ([1-9]\d* warnings?) and 0 errors\.$/u.exec(text)
  if (warnings?.[1]) {
    return { kind: 'error', text: warnings[1], tone: null }
  }
  const count =
    /^Found (?:\d+ warnings? and )?(\d+) errors?(?:\.| in )/u.exec(text) ??
    /^Errors\s{2,}(\d+) errors?$/u.exec(text) ??
    /^error: could not compile .* due to (\d+) previous errors?/u.exec(text)
  if (count) {
    const errors = Number(count[1])
    return errors === 0
      ? good('error', '0 errors')
      : bad('error', errors === 1 ? '1 error' : `${errors} errors`)
  }
  const code = TYPE_ERROR.exec(text)
  if (code?.[1]) {
    return bad('error', code[1])
  }
  return /^✗ Build failed in\b/u.test(text)
    ? bad('error', 'build failed')
    : /^(?:⨯ )?Failed to compile\b/u.test(text)
      ? bad('error', 'failed to compile')
      : null
}

/** After this the errors above are gone. */
const COMPILED = /^\s*✓ (?:Compiled|built)\b|^\s*Compiled successfully\b/u

const HOST_PORT =
  /(?<![\w.])(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})(?!\d)/iu
const NAMED_PORT = /\b(?:listening|serving)\b.*\bport:? (\d{2,5})(?!\d)/iu
const SERVING = /\b(?:local:|listening|running|serving|served|started|ready|available)/iu
/** "Running 30s test @ http://…" loads a server and is none. */
const NOT_SERVING =
  /\b(?:refused|in use|already|fail(?:ed|ure|s)?|error|cannot|unable|could not|debugger|proxy|waiting|test(?= @)|E[A-Z]{6,})\b/iu
/** The server ended, and what restarts it waits for a file to change. */
const SERVER_ENDED = /\bapp crashed\b|\bclean exit\b|^(?:Failed|Completed) running /u

function readPort(line: string): TerminalStat | null {
  const isAddress = /^[\s*➜→-]*https?:\/\/\S+$/u.test(line)
  if (NOT_SERVING.test(line) || !(isAddress || SERVING.test(line))) {
    return null
  }
  const port = (HOST_PORT.exec(line) ?? NAMED_PORT.exec(line))?.[1]
  return port ? { kind: 'port', text: `:${port}`, tone: null } : null
}

const TOOK =
  /\b(?:built|done|ready|finished|compiled|completed)\b.*?\bin (\d+(?:\.\d+)?) ?(ms|s|m)\b/iu
/** Of a test run, the time of one part says nothing. */
const TOOK_IN_TESTS = /^\s*(?:test result:|Finished `?test\b)/u
/** "Finished" alone may still have found something. */
const WENT_THROUGH = /✓|\bsuccessfully\b|\bprofile \[/u

function readTime(line: string): TerminalStat | null {
  const [, value, unit] = TOOK_IN_TESTS.test(line) ? [] : (TOOK.exec(line) ?? [])
  return value
    ? {
        kind: 'time',
        text: `${value}${unit}`,
        tone: WENT_THROUGH.test(line) && !/\bready\b/iu.test(line) ? 'good' : null,
      }
    : null
}

/**
 * Reads the result of the last command from the lines of a plain terminal, for the few programs
 * whose words are certain. A failure comes before everything else; whatever is in doubt is nothing.
 */
export function readTerminalStat(
  lines: readonly string[],
  /** The shell waits for a command: what ran is over, and a server among it is gone. */
  { isAtPrompt = false }: { isAtPrompt?: boolean } = {},
): TerminalStat | null {
  const start = lines.findLastIndex(startsOutput)
  const output = lines.slice(start + 1)
  const isWhole = start >= 0 || output.some(line => /^\s*Finished `?test\b/u.test(line))
  const results = [
    readVitestOrJest(output),
    readPytest(output),
    readPlaywright(output, start >= 0),
    readCargo(output, isAtPrompt && isWhole),
    readGo(output, isAtPrompt),
  ].filter(result => result !== null)
  const tests =
    results.find(({ tone }) => tone === 'bad') ??
    (output.some(line => BROKE_OFF.test(line)) ? null : (results[0] ?? null))
  const exit = newest(output, readExit)
  const compiled = output.findLastIndex(line => COMPILED.test(line))
  const error = newest(output.slice(compiled + 1), readError)
  const failure = [tests, exit, error].find(fact => fact?.tone === 'bad')
  if (failure) {
    return failure
  }
  const ended = output.findLastIndex(line => EXIT.test(line) || SERVER_ENDED.test(line))
  const serving = output.slice(ended + 1)
  const port = isAtPrompt
    ? null
    : (newest(
        serving.filter(line => /\blocal:/iu.test(line)),
        readPort,
      ) ?? newest(serving, readPort))
  return tests ?? port ?? error ?? exit ?? newest(output, readTime)
}

const stats = new WeakMap<TerminalScreenDigest, TerminalStat | null>()

/**
 * The same for a screen as the cards read it, which nobody works out twice. A full-screen program
 * has no last line, so its screen comes down to nothing.
 */
export function readDigestStat(digest: TerminalScreenDigest): TerminalStat | null {
  let stat = stats.get(digest)
  if (stat === undefined) {
    const { lines, isFullScreen, isAtPrompt } = digest
    stat = isFullScreen ? null : readTerminalStat(lines, { isAtPrompt })
    stats.set(digest, stat)
  }
  return stat
}
