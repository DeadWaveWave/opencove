import { setTimeout as delay } from 'node:timers/promises'
import { Script, createContext } from 'node:vm'
import type {
  CanvasNodeDetailDto,
  GetNodeResult,
  TerminalRunDto,
} from '../../../shared/contracts/dto/nodeControl'
import type { GetSessionPresentationSnapshotResult } from '../../../shared/contracts/dto/controlSurface'
import type { CommandContext } from '../core/command'
import { CliError } from '../core/errors'
import { commandLine } from '../core/shellWord'
import { replayOutput } from '../core/screenReplay'
import { renderShellCommand } from '../../../shared/utils/shellCommand'
import { shellFlavour } from '../core/shellFlavour'
import { durationMs, durationText } from '../core/waitBudget'

export type TerminalNode = CanvasNodeDetailDto & { terminal: TerminalRunDto }

/** The single-terminal result shape shared by get, run, wait and stop. */
export function terminalResult(node: TerminalNode) {
  const { terminal } = node
  return {
    node: { id: node.id, title: node.title, projectId: node.projectId, spaceId: node.spaceId },
    sessionId: terminal.sessionId,
    state: terminal.state,
    exitCode: terminal.exitCode,
    ...(terminal.stopped ? { stopped: true } : {}),
    startedAt: terminal.startedAt,
    endedAt: terminal.endedAt,
    command: terminal.command,
  }
}

/** The directory a terminal runs in, as terminal run and terminal restart report it. */
export function terminalCwd(node: TerminalNode): string | null {
  // A TerminalNode is a terminal already: its data carries the terminal fields.
  const data = node.data as { executionDirectory?: string | null } | undefined
  return data?.executionDirectory ?? null
}

/** The Worker the terminal runs on; null when not recorded, or on an older Worker. */
export function terminalEndpoint(node: TerminalNode): string | null {
  return (node.data as { endpointId?: string | null } | undefined)?.endpointId ?? null
}

export function workerLacksTerminalRuns(): CliError {
  return new CliError(
    'cli.unsupported',
    5,
    'The connected OpenCove Worker is older than this CLI and does not report terminal run state.',
    'Restart or update OpenCove, then retry.',
  )
}

function notATerminal(node: CanvasNodeDetailDto): CliError {
  return new CliError(
    'node.unsupported_operation',
    1,
    `${JSON.stringify(node.title)} is a ${node.kind} node, not a terminal.`,
    'For an agent window, use agent get or agent read instead.',
    undefined,
    undefined,
    ['opencove terminal list', commandLine('opencove', 'node', 'get', '--node', node.id)],
  )
}

/** Proves the node is a terminal this Worker reports run state for. */
export function asTerminalNode(node: CanvasNodeDetailDto): TerminalNode {
  if (node.kind !== 'terminal') {
    throw notATerminal(node)
  }
  if (!node.terminal) {
    throw workerLacksTerminalRuns()
  }
  return node as TerminalNode
}

export async function readTerminalNode(
  ctx: Pick<CommandContext, 'invoke'>,
  nodeId: string,
): Promise<TerminalNode> {
  const { node } = (await ctx.invoke(
    'node.get',
    { nodeId },
    { fresh: true, timeoutMs: 20_000 },
  )) as GetNodeResult
  return asTerminalNode(node)
}

// Saved output has no recorded geometry; any grid reads the same, since wrapped rows are joined.
const SAVED_OUTPUT_GRID = { cols: 400, rows: 200, bufferKind: 'normal' as const }
const MAX_HISTORY_LINES = 5000

/** The lines a terminal printed, and whether they fill the history (older lines scrolled away). */
function outputLines(snapshot: Parameters<typeof replayOutput>[0], history: boolean) {
  const { lines, rows } = replayOutput(snapshot, history ? MAX_HISTORY_LINES : 0)
  return { lines, full: history && rows >= MAX_HISTORY_LINES }
}

/**
 * The lines the terminal printed (a line wider than the window is one line, not one per row): the
 * live (or just-exited) screen this Worker holds, else the output saved for the node, which
 * survives a Worker restart.
 */
export async function readTerminalLines(
  ctx: Pick<CommandContext, 'invoke'>,
  node: TerminalNode,
  history: boolean,
): Promise<{ source: 'live' | 'saved' | 'none'; lines: string[]; full: boolean }> {
  const sessionId = node.terminal.sessionId
  if (sessionId) {
    try {
      const snapshot = (await ctx.invoke(
        'session.presentationSnapshot',
        { sessionId },
        { fresh: true, timeoutMs: 20_000 },
      )) as GetSessionPresentationSnapshotResult
      return { source: 'live', ...outputLines(snapshot, history) }
    } catch (error) {
      // The Worker no longer holds the session (restart, retired); fall back to saved output.
      if (!(error instanceof CliError) || error.exitCode !== 1) {
        throw error
      }
    }
  }
  const saved = (await ctx.invoke(
    'sync.readNodeScrollback',
    { nodeId: node.id },
    { fresh: true, timeoutMs: 20_000 },
  )) as string | null
  if (!saved) {
    return { source: 'none', lines: [], full: false }
  }
  return {
    source: 'saved',
    ...outputLines({ ...SAVED_OUTPUT_GRID, serializedScreen: saved }, history),
  }
}

const OUTPUT_TAIL_LINES = 20

export async function outputTail(
  ctx: Pick<CommandContext, 'invoke'>,
  node: TerminalNode,
): Promise<string[]> {
  try {
    return (await readTerminalLines(ctx, node, true)).lines.slice(-OUTPUT_TAIL_LINES)
  } catch (error) {
    if (error instanceof CliError && error.exitCode === 1) {
      return []
    }
    throw error
  }
}

/** `source` is the regex as the caller wrote it (RegExp#source escapes `/`). */
export type TerminalWaitUntil =
  | { kind: 'exit' }
  /** `firstMatch`: the index of the first matching line, -1 for none, 'slow' when out of time. */
  | { kind: 'output'; firstMatch: (lines: readonly string[]) => number | 'slow'; source: string }
  /** Nothing new printed for `ms`: it does not know that a command ended. */
  | { kind: 'quiet'; ms: number; source: string }

export const DEFAULT_TERMINAL_WAIT_MS = 600_000
const UNREACHABLE_GRACE_MS = 30_000
const POLL_MIN_MS = 250
const POLL_MAX_MS = 1_000
/** An echo shows up at once; nothing printed this long after typing means none comes. */
const ECHO_SETTLE_MS = 2_000

export function parseTerminalUntil(value: unknown): TerminalWaitUntil {
  const text = value === undefined ? 'exit' : String(value)
  if (text === 'exit') {
    return { kind: 'exit' }
  }
  if (text.startsWith('quiet:')) {
    return parseQuiet(text)
  }
  if (text.startsWith('output:') && text.length > 'output:'.length) {
    const source = text.slice('output:'.length)
    try {
      return { kind: 'output', firstMatch: outputMatcher(new RegExp(source, 'gm')), source }
    } catch (error) {
      throw new CliError(
        'cli.usage',
        2,
        `Invalid --until regular expression: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  throw new CliError(
    'cli.usage',
    2,
    `Invalid --until ${JSON.stringify(text)}: expected exit, output:<regex> or quiet:<duration>.`,
    'For example: --until exit, --until "output:Listening on" or --until quiet:5s.',
  )
}

/**
 * Output lines come from programs the caller does not control, and a regex test runs
 * synchronously, out of reach of --timeout. Three bounds keep hostile output from holding the
 * wait: only a line's last OUTPUT_MATCH_CHARS characters are searched, one line gets one clock
 * (OUTPUT_MATCH_MS), and one read of the output gets OUTPUT_READ_CLOCKS of them however many
 * lines it holds. The clock judges what the pattern does on the real output (it stops `(a+)+$`
 * on a long run of `a`), so no pattern is refused for its shape.
 */
const OUTPUT_MATCH_CHARS = 4096
const OUTPUT_MATCH_MS = 1_000
const OUTPUT_READ_CLOCKS = 4
// The search starts at lastIndex inside the whole line (the pattern is global), so `^`, `\b` and
// lookbehinds see the real line: testing a slice would let `^` match in the middle of it.
const FIRST_MATCH = new Script(
  `lines.findIndex(line => {
    pattern.lastIndex = line.length > cap ? line.length - cap : 0
    return pattern.test(line)
  })`,
)

function outputMatcher(
  pattern: RegExp,
  clockMs = OUTPUT_MATCH_MS,
): (lines: readonly string[]) => number | 'slow' {
  const sandbox = { pattern, cap: OUTPUT_MATCH_CHARS, lines: [] as readonly string[] }
  const context = createContext(sandbox)
  const timed = (lines: readonly string[], ms: number): number | 'slow' => {
    sandbox.lines = lines
    try {
      return FIRST_MATCH.runInContext(context, { timeout: Math.max(1, Math.ceil(ms)) }) as number
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
        throw error
      }
      return 'slow'
    } finally {
      sandbox.lines = []
    }
  }
  return lines => {
    const all = timed(lines, clockMs)
    if (all !== 'slow' || lines.length <= 1) {
      return all
    }
    // Many long lines can use up one clock between them, which is not the pattern's fault: each
    // line now gets its own clock, inside one deadline for the whole read.
    const deadline = Date.now() + clockMs * (OUTPUT_READ_CLOCKS - 1)
    for (let at = 0; at < lines.length; at += 1) {
      const left = deadline - Date.now()
      if (left <= 0) {
        return 'slow'
      }
      const one = timed([lines[at]], Math.min(clockMs, left))
      if (one !== -1) {
        return one === 'slow' ? 'slow' : at
      }
    }
    return -1
  }
}

/** `quiet:<n>ms|s|m|h`; shorter than one poll (POLL_MAX_MS) cannot be observed and is refused. */
function parseQuiet(text: string): TerminalWaitUntil {
  const source = text.slice('quiet:'.length)
  // The same units as every other duration (durationMs); a bare number is not one here.
  const ms = /^\d+(?:\.\d+)?(ms|s|m|h)$/.test(source) ? durationMs(source) : Number.NaN
  if (!(ms >= POLL_MAX_MS)) {
    throw new CliError(
      'cli.usage',
      2,
      `Invalid --until ${JSON.stringify(text)}: quiet needs a duration of at least 1s, e.g. quiet:5s.`,
    )
  }
  return { kind: 'quiet', ms, source }
}

function isUnreachable(error: unknown): boolean {
  return error instanceof CliError && (error.exitCode === 3 || error.code === 'transport.timeout')
}

/**
 * A point in a terminal's output: how many lines there were, and hashes of the last lines (at
 * most ANCHOR_LINES, older first) to find that point again once the capped history scrolls.
 * Within one process the lines themselves are kept too (`lines`): a cursor carries only hashes.
 */
export type OutputBaseline = { count: number; hashes: string[]; lines?: readonly string[] }

const ANCHOR_LINES = 3

/** FNV-1a, 8 hex digits: enough to find one line again among a few thousand. */
function lineHash(line: string | undefined): string {
  let hash = 0x811c9dc5
  for (const char of line ?? '') {
    hash ^= char.codePointAt(0) as number
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

function baselineOf(lines: readonly string[]): OutputBaseline {
  return { count: lines.length, hashes: lines.slice(-ANCHOR_LINES).map(lineHash), lines }
}

/** The point after everything the terminal has printed so far. */
export async function readOutputBaseline(
  ctx: Pick<CommandContext, 'invoke'>,
  node: TerminalNode,
): Promise<OutputBaseline> {
  return baselineOf((await readTerminalLines(ctx, node, true)).lines)
}

/**
 * The opaque `--after` cursor for lines already read: `<line count>-<h1>.<h2>.<h3>`, the hashes
 * of the last lines, older first (no output: the hash of an empty line).
 */
function outputCursor(baseline: OutputBaseline): string {
  return `${baseline.count}-${baseline.hashes.length ? baseline.hashes.join('.') : lineHash('')}`
}

/** Reads the cursor, and the one-hash form `<count>-<h>` earlier CLIs printed. */
export function parseOutputCursor(value: unknown): OutputBaseline {
  const match = /^(\d{1,9})-([0-9a-f]{8}(?:\.[0-9a-f]{8}){0,2})$/.exec(String(value))
  const count = Number(match?.[1])
  const hashes = count === 0 ? [] : (match?.[2].split('.') ?? [])
  if (!match || hashes.length > count) {
    throw new CliError(
      'cli.usage',
      2,
      `Invalid --after ${JSON.stringify(String(value))}: pass the cursor a terminal wait printed in next.`,
    )
  }
  return { count, hashes }
}

/**
 * The lines printed after the baseline, or null when the baseline is gone (scrolled out of the
 * capped history, or cleared): which lines are new is then unknown, and none answers — never an
 * earlier run's output. A rewritten last line (a prompt typed on, a progress line) counts as new.
 *
 * Below the cap no line scrolls away, so the baseline is where its count says or nowhere. At
 * the cap lines leave from the top: the anchor (the baseline's last lines) can only have moved
 * up, so the nearest match at or above its old place wins; a repeated prompt further down is new
 * output, never the anchor. A line already read is never returned as new.
 */
function linesAfter(lines: string[], baseline: OutputBaseline, full: boolean): string[] | null {
  const { count, hashes } = baseline
  if (count === 0) {
    return lines
  }
  const shifted = baseline.lines ? afterKnownLines(lines, baseline.lines, full) : null
  if (shifted !== null) {
    return lines.slice(shifted)
  }
  const older = hashes.slice(0, -1)
  /** Do these hashes describe the lines ending just before `end`? */
  const endsAt = (end: number, want: readonly string[]) =>
    end >= want.length &&
    end <= lines.length &&
    want.every((hash, index) => lineHash(lines[end - want.length + index]) === hash)
  /** The first unread line when the anchor starts at `start`: whole, or with its last line rewritten. */
  const anchoredAt = (start: number): number | null => {
    const end = start + hashes.length
    if (endsAt(end, hashes)) {
      return end
    }
    if (
      older.length > 0
        ? endsAt(end - 1, older) && end - 1 < lines.length
        : !full && end <= lines.length
    ) {
      return end - 1
    }
    return null
  }
  const expected = count - hashes.length
  const lowest = full ? 0 : expected
  for (let start = expected; start >= lowest; start -= 1) {
    const next = anchoredAt(start)
    if (next !== null) {
      return lines.slice(next)
    }
  }
  return null
}

/**
 * The first unread line when the lines read before are all known: the history scrolled by
 * `dropped` lines (none below the cap) and every line still held is unchanged, except a
 * rewritten last line, which counts as new. The smallest scroll wins, so a repeated prompt is
 * never taken for the old one. At the cap the top line may be cut by the scroll and is not
 * compared. Null when no scroll fits (a cleared or redrawn screen).
 */
function afterKnownLines(lines: string[], read: readonly string[], full: boolean): number | null {
  // At least ANCHOR_LINES compared lines, the cut top line and the rewritable last one aside.
  const most = full ? read.length - ANCHOR_LINES - 2 : 0
  const first = full ? 1 : 0
  for (let dropped = 0; dropped <= most; dropped += 1) {
    const kept = read.length - dropped
    if (kept > lines.length) {
      continue
    }
    let same = true
    for (let index = first; index < kept - 1 && same; index += 1) {
      same = read[dropped + index] === lines[index]
    }
    if (same) {
      return read[read.length - 1] === lines[kept - 1] ? kept : kept - 1
    }
  }
  return null
}

/** Typed lines whose echo has not been read yet; `seen` once the first one was. */
type EchoState = { pending: string[]; seen: boolean }

/** Text as an echo compares it: whitespace says nothing, since a wrap can drop or move it. */
const squashed = (text: string) => text.replace(/\s+/gu, '')

/**
 * Where the echo of `typed` that starts on row `start` ends: the index after its last row.
 * A shell wraps a typed line wider than the window itself (bash with ' \r', zsh with
 * ' \r<char>\r'), and an erase at the start of the new row ends the soft wrap, so the replay
 * can show one echo as several lines. The echo begins on `start` and goes on over the next rows.
 * `partial` when the rows up to the end of `rows` are an echo that has only begun.
 */
function echoEnd(rows: readonly string[], start: number, typed: string): number | 'partial' | null {
  const want = squashed(typed)
  const first = squashed(rows[start])
  if (!want || !first) {
    return null
  }
  let joined = first
  let end = start + 1
  for (;;) {
    // Only an echo that begins on the first row: one printed on a later row is not this one.
    const at = joined.indexOf(want)
    if (at >= 0 && at < first.length) {
      return end
    }
    // An echo that began on the first row has ended within these rows.
    if (joined.length >= first.length + want.length) {
      return null
    }
    if (end >= rows.length) {
      break
    }
    joined += squashed(rows[end])
    end += 1
  }
  for (let at = joined.length - want.length + 1; at < first.length; at += 1) {
    if (at >= 0 && want.startsWith(joined.slice(at))) {
      return 'partial'
    }
  }
  return null
}

/**
 * Typed text's echo is not output. The first typed line's echo begins on the head of what
 * follows the baseline (its first non-blank line, e.g. the prompt typed on) and may go on over
 * the rows the shell wrapped it onto: they and the lines before them are read. When the head
 * begins anything else, nothing echoes (a password prompt) and every line counts; an echo that
 * has only begun is waited for (`begun`: its rows stay unread). Once the first echo was read, each later typed line's echo is the
 * next line (and the rows it wrapped onto) holding it, and only those are removed: output printed
 * between two echoes stays.
 */
function skipEcho(
  fresh: string[],
  state: EchoState,
): { fresh: string[]; state: EchoState; begun?: true } {
  let rest = fresh
  let { pending, seen } = state
  if (!seen && pending.length > 0) {
    const head = rest.findIndex(line => line.trim() !== '')
    if (head < 0) {
      return { fresh: [], state }
    }
    const end = echoEnd(rest, head, pending[0])
    if (end === 'partial') {
      // Not read yet: the next read sees these rows again, with the rest of the echo.
      return { fresh: [], state, begun: true }
    }
    if (end === null) {
      return { fresh, state: { pending: [], seen: false } }
    }
    rest = rest.slice(end)
    pending = pending.slice(1)
    seen = true
  }
  const kept: string[] = []
  for (let index = 0; index < rest.length; index += 1) {
    const end = pending.length > 0 ? echoEnd(rest, index, pending[0]) : null
    if (typeof end === 'number') {
      pending = pending.slice(1)
      index = end - 1
    } else {
      kept.push(rest[index])
    }
  }
  return { fresh: kept, state: { pending, seen } }
}

/** @internal */
export const skipEchoForTests = skipEcho

/** The lines a send types, as their echo shows them (trimmed, blank lines left out). */
export function typedLines(text: string): string[] {
  return text
    .split(/\r\n|\r|\n/u)
    .map(line => line.trim())
    .filter(line => line.length > 0)
}

/** @internal */
export const linesAfterForTests = linesAfter

/** @internal */
export const outputMatcherForTests = outputMatcher

/** @internal */
export const cursorOfForTests = (lines: string[]) => outputCursor(baselineOf(lines))

/** The last lines for a report that is already decided (a timeout): never fails it. */
async function bestEffortTail(ctx: Pick<CommandContext, 'invoke'>, node: TerminalNode) {
  try {
    return await outputTail(ctx, node)
  } catch {
    return []
  }
}

/**
 * Waits for a terminal by bounded polling of its run record (node.get), not the event stream.
 * The record is the durable truth and outlives the Worker process: after a restart the same read
 * answers with the recorded end or `unknown`, while an event stream would end with nothing to say
 * and agent events carry no terminal exits. One read per 250 ms–1 s is cheap for a Worker.
 * The wait is pinned to the session it started on: a replaced session ends it as `unknown`.
 *
 * An output wait reads the whole output, the output so far included: "until the output shows X"
 * is a condition that may already hold. With `after` it counts only the lines after that point,
 * and every command it prints to continue carries `--after` for the lines it has read, so a
 * continued wait starts exactly where this one stopped.
 */
export async function waitForTerminal(
  ctx: Pick<CommandContext, 'invoke' | 'io'>,
  start: TerminalNode,
  options: {
    until: TerminalWaitUntil
    timeoutMs: number
    /** The command that continues this wait, without `--after`. */
    resumeCommand: string
    /** Count only lines after this point (`terminal send --until`, `terminal wait --after`). */
    after?: OutputBaseline
    /** Lines just typed (typedLines): their echo after `after` is not output. */
    echo?: string[]
    /** Flag a match on the first read: the line was printed before this wait began. */
    reportAlreadyPrinted?: boolean
    /** The wait follows typed input: a timeout says the text was typed. */
    typed?: boolean
    /** Say first how to continue the wait: for a command that also started what it waits for. */
    announce?: boolean
  },
) {
  const deadline = Date.now() + options.timeoutMs
  const heldSessionId = start.terminal.sessionId
  const { until } = options
  /** Lines before this point are read; null = the whole output counts. */
  let baseline: OutputBaseline | null = options.after ?? null
  // Prose on stderr names the command as the caller's shell reads it, like `next` does.
  const resumeCommand = () =>
    baseline && options.after
      ? `${options.resumeCommand} --after ${outputCursor(baseline)}`
      : options.resumeCommand
  const resume = () => renderShellCommand(resumeCommand(), shellFlavour(ctx.io.env ?? {}))
  let announced = !options.announce || start.terminal.state !== 'running'
  const announce = () => {
    if (!announced) {
      announced = true
      ctx.io.stderr.write(
        `Waiting for terminal ${start.id}. If interrupted, continue with: ${resume()} (the command keeps running; do not run it again).\n`,
      )
    }
  }
  /** Typed lines whose echo has not been read; an echo arrives at once or not at all. */
  let echo: EchoState = { pending: options.echo ?? [], seen: false }
  const startedAt = Date.now()
  // Printed before the wait, so a caller whose own time limit ends it still knows how to go on
  // without running the command a second time. After typing, it waits until the echo was read:
  // a continuation from before the echo would count the echo as output.
  if (echo.pending.length === 0) {
    announce()
  }
  let node = start
  let interval = POLL_MIN_MS
  let unreachableSince: number | null = null
  let firstRead = true
  /** The last lines read, for the tail of a timeout; null after a failed read. */
  let lastLines: string[] | null = null
  const warnings: string[] = []
  /** The counted lines so far (after the baseline and the echo), last OUTPUT_TAIL_LINES. */
  let printed: string[] = []
  /** When a counted line last appeared: the quiet condition measures from here. */
  let lastNewAt = startedAt
  /** What a wait that gives up leaves behind: the terminal, untouched by the wait itself. */
  const keepsRunning = () =>
    options.typed
      ? 'The text was typed; the terminal keeps running.'
      : 'It is still running and nothing was sent to it.'
  /** A transport loss is tolerated for the same grace whichever read hit it. */
  const unreachable = (error: unknown) => {
    if (!isUnreachable(error)) {
      throw error
    }
    unreachableSince ??= Date.now()
    if (Date.now() - unreachableSince >= UNREACHABLE_GRACE_MS || Date.now() >= deadline) {
      throw new CliError(
        'context.unreachable',
        3,
        "Lost the OpenCove Worker while waiting; the terminal's outcome is unknown.",
        'When OpenCove is running again, check the terminal.',
        { state: 'unknown', lastKnown: terminalResult(node) },
        undefined,
        [commandLine('opencove', 'terminal', 'get', '--node', node.id)],
      )
    }
  }
  for (;;) {
    if (node.terminal.sessionId !== heldSessionId) {
      return {
        ...terminalResult(node),
        state: 'unknown' as const,
        exitCode: null,
        endedAt: null,
        reason: 'session_replaced',
      }
    }
    if (until.kind !== 'exit') {
      let read: { lines: string[]; full: boolean } | null = null
      try {
        read = await readTerminalLines(ctx, node, true)
        unreachableSince = null
      } catch (error) {
        unreachable(error)
      }
      lastLines = read?.lines ?? null
      if (read) {
        const { lines, full } = read
        let fresh = baseline ? linesAfter(lines, baseline, full) : lines
        if (fresh === null) {
          fresh = []
          if (!warnings.includes('baseline_lost')) {
            warnings.push('baseline_lost')
            ctx.io.stderr.write(
              'The lines read before are no longer in the terminal history (scrolled out or cleared); only output printed from now on counts.\n',
            )
          }
        }
        let echoBegun = false
        if (echo.pending.length > 0) {
          let begun: true | undefined
          ;({ fresh, state: echo, begun } = skipEcho(fresh, echo))
          echoBegun = begun === true
          if (echo.pending.length > 0 && !echo.seen && Date.now() - startedAt >= ECHO_SETTLE_MS) {
            // Nothing printed since typing: nothing echoes.
            echo = { pending: [], seen: false }
          }
        }
        const at = until.kind === 'output' ? until.firstMatch(fresh) : -1
        const tail = (upTo: number) =>
          [...printed, ...fresh.slice(0, upTo)].slice(-OUTPUT_TAIL_LINES)
        const warned = warnings.length > 0 ? { warnings } : {}
        if (at === 'slow') {
          throw new CliError(
            'terminal.wait_pattern_slow',
            1,
            `The --until regular expression ${JSON.stringify(until.source)} is too slow on this terminal's output, so the wait stopped. ${keepsRunning()}`,
            `A pattern gets ${OUTPUT_MATCH_MS / 1000}s for a line and ${(OUTPUT_MATCH_MS * OUTPUT_READ_CLOCKS) / 1000}s for one read of the output. Wait again with a simpler pattern (a repeated group that itself repeats, such as (a+)+, is the usual cause) or with --until quiet:<duration>.`,
            {
              reason: 'pattern_too_slow',
              next: [commandLine('opencove', 'terminal', 'read', '--node', node.id)],
              lastKnown: terminalResult(node),
              outputTail: tail(fresh.length),
            },
          )
        }
        if (at >= 0) {
          const alreadyPrinted = firstRead && options.reportAlreadyPrinted === true
          if (alreadyPrinted) {
            ctx.io.stderr.write('Matched a line printed before this wait began.\n')
          }
          return {
            ...terminalResult(node),
            matched: fresh[at],
            outputTail: tail(at + 1),
            ...(alreadyPrinted ? { alreadyPrinted } : {}),
            ...warned,
          }
        }
        // The output so far, read first by a wait without a starting point, is not new.
        if (fresh.length > 0 && !(firstRead && !options.after)) {
          lastNewAt = Date.now()
        }
        printed = tail(fresh.length)
        firstRead = false
        if (node.terminal.state !== 'running') {
          return {
            ...terminalResult(node),
            matched: null,
            // A terminal that ended prints nothing more: it is quiet.
            ...(until.kind === 'quiet' && node.terminal.state === 'exited'
              ? { quiet: true as const }
              : {}),
            outputTail: lines.slice(-OUTPUT_TAIL_LINES),
            ...warned,
          }
        }
        if (until.kind === 'quiet' && Date.now() - lastNewAt >= until.ms) {
          return {
            ...terminalResult(node),
            matched: null,
            quiet: true,
            outputTail: printed,
            ...warned,
          }
        }
        // These lines are read: the next read looks only at what comes after them. An echo that
        // has only begun is read again, whole, next time.
        if (!echoBegun) {
          baseline = baselineOf(lines)
        }
        if (echo.pending.length === 0 || echo.seen) {
          announce()
        }
      }
    } else if (node.terminal.state === 'exited') {
      return { ...terminalResult(node), outputTail: await outputTail(ctx, node) }
    } else if (node.terminal.state === 'unknown') {
      // Not observable by this Worker and no recorded end: say so instead of waiting forever.
      return { ...terminalResult(node), reason: 'session_not_observed' }
    }
    if (Date.now() >= deadline) {
      const tail =
        until.kind !== 'exit'
          ? (lastLines ?? []).slice(-OUTPUT_TAIL_LINES)
          : await bestEffortTail(ctx, node)
      const noMatch =
        until.kind === 'output'
          ? ` No line matched ${until.source}.`
          : until.kind === 'quiet'
            ? ` The output did not stay quiet for ${until.source}.`
            : ''
      throw new CliError(
        'terminal.wait_timeout',
        124,
        `Timed out after ${durationText(options.timeoutMs)} waiting for the terminal.${noMatch} ${keepsRunning()}`,
        `Keep waiting: ${resume()}`,
        {
          reason: 'wait_timeout',
          next: [resumeCommand()],
          lastKnown: terminalResult(node),
          outputTail: tail,
        },
      )
    }
    try {
      await delay(Math.min(interval, Math.max(0, deadline - Date.now())), undefined, {
        signal: ctx.io.signal,
      })
    } catch {
      throw new CliError(
        'cli.interrupted',
        130,
        `Terminal wait interrupted. ${options.typed ? 'The text was typed; the' : 'The'} terminal keeps running.`,
        `Resume: ${resume()}`,
      )
    }
    interval = Math.min(POLL_MAX_MS, Math.round(interval * 1.5))
    try {
      node = await readTerminalNode(ctx, node.id)
      unreachableSince = null
    } catch (error) {
      unreachable(error)
    }
  }
}

export function terminalWaitExitCode(result: unknown): number {
  const value = result as {
    state?: string
    exitCode?: number | null
    matched?: string | null
    quiet?: true
  }
  if (value.quiet === true) {
    // Quiet because it ended: the command's own exit code decides, as for an exit wait.
    return value.state !== 'exited' || value.exitCode === 0 ? 0 : 1
  }
  if (value.matched !== undefined) {
    return value.matched === null ? 1 : 0
  }
  return value.state === 'exited' && value.exitCode === 0 ? 0 : 1
}

/** The `terminal wait` that continues a wait on this terminal for the same condition. */
export function terminalWaitCommand(nodeId: string, until?: string): string {
  const condition = until && until !== 'exit' ? ['--until', until] : []
  return commandLine('opencove', 'terminal', 'wait', '--node', nodeId, ...condition)
}

/**
 * One stderr line when a wait ended because the command ended with a non-zero code and that is
 * why opencove exits 1: the command's outcome, not a failure of opencove (run, send, wait, restart).
 */
export function reportCommandExit(
  ctx: Pick<CommandContext, 'io'>,
  waited: unknown,
  label: string,
): void {
  const value = waited as { state?: string; exitCode?: number | null; matched?: string | null }
  if (
    value.state === 'exited' &&
    typeof value.exitCode === 'number' &&
    value.exitCode !== 0 &&
    typeof value.matched !== 'string'
  ) {
    ctx.io.stderr.write(
      `${JSON.stringify(label)} ran to its end and exited ${value.exitCode}; opencove exits 1 to report that. The result is complete.\n`,
    )
  }
}
