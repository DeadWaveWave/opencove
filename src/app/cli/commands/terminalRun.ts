import { setTimeout as delay } from 'node:timers/promises'
import type {
  CanvasNodeDetailDto,
  GetNodeResult,
  TerminalRunDto,
} from '../../../shared/contracts/dto/nodeControl'
import type { GetSessionPresentationSnapshotResult } from '../../../shared/contracts/dto/controlSurface'
import type { CommandContext } from '../core/command'
import { CliError } from '../core/errors'
import { replayOutput } from '../core/screenReplay'
import { renderShellCommand } from '../../../shared/utils/shellCommand'
import { shellFlavour } from '../core/shellFlavour'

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
    ['opencove terminal list', `opencove node get --node ${node.id}`],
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

export type TerminalWaitUntil = { kind: 'exit' } | { kind: 'output'; pattern: RegExp }

export const DEFAULT_TERMINAL_WAIT_MS = 600_000
const UNREACHABLE_GRACE_MS = 30_000
const POLL_MIN_MS = 250
const POLL_MAX_MS = 1_000

export function parseTerminalUntil(value: unknown): TerminalWaitUntil {
  const text = value === undefined ? 'exit' : String(value)
  if (text === 'exit') {
    return { kind: 'exit' }
  }
  if (text.startsWith('output:') && text.length > 'output:'.length) {
    try {
      return { kind: 'output', pattern: new RegExp(text.slice('output:'.length), 'm') }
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
    `Invalid --until ${JSON.stringify(text)}: expected exit or output:<regex>.`,
    'For example: --until exit, or --until "output:Listening on".',
  )
}

function isUnreachable(error: unknown): boolean {
  return error instanceof CliError && (error.exitCode === 3 || error.code === 'transport.timeout')
}

type OutputBaseline = { count: number; last: string | undefined }

/** Every rendered line counts: the terminal's whole output. */
const WHOLE_OUTPUT: OutputBaseline = { count: 0, last: undefined }

/**
 * The lines printed after the baseline was taken. The history is capped, so once it is full the
 * baseline's last line is found again by content; a rewritten last line counts as new output.
 * When a full history no longer holds that line, which lines are new is unknown: none answers
 * (never an earlier run's output). The wait moves its baseline on after every read, so this
 * needs more than a whole history of output between two reads.
 */
function linesAfter(lines: string[], baseline: OutputBaseline, full: boolean): string[] {
  const { count, last } = baseline
  if (count === 0 || lines.length < count) {
    return lines
  }
  if (lines[count - 1] === last) {
    return lines.slice(count)
  }
  if (!full) {
    return lines.slice(count - 1)
  }
  const at = lines.lastIndexOf(last as string)
  return at < 0 ? [] : lines.slice(at + 1)
}

/** @internal */
export const linesAfterForTests = linesAfter

/**
 * Waits for a terminal by bounded polling of its run record (node.get), not the event stream.
 * The record is the durable truth and outlives the Worker process: after a restart the same read
 * answers with the recorded end or `unknown`, while an event stream would end with nothing to say
 * and agent events carry no terminal exits. One read per 250 ms–1 s is cheap for a Worker.
 * The wait is pinned to the session it started on: a replaced session ends it as `unknown`.
 *
 * Output matching counts lines printed after the wait starts, unless `wholeOutput` (a terminal this
 * command just created) or the session had already ended at the first read: then "did it print X"
 * has an answer in the whole rendered buffer.
 */
export async function waitForTerminal(
  ctx: Pick<CommandContext, 'invoke' | 'io'>,
  start: TerminalNode,
  options: {
    until: TerminalWaitUntil
    timeoutMs: number
    resumeCommand: string
    wholeOutput?: boolean
    /** Say first how to continue the wait: for a command that also started what it waits for. */
    announce?: boolean
  },
) {
  const deadline = Date.now() + options.timeoutMs
  const heldSessionId = start.terminal.sessionId
  // Prose on stderr names the command as the caller's shell reads it, like `next` does.
  const resume = renderShellCommand(options.resumeCommand, shellFlavour(ctx.io.env ?? {}))
  if (options.announce && start.terminal.state === 'running') {
    // Printed before the wait, so a caller whose own time limit ends it still knows how to go on
    // without running the command a second time.
    ctx.io.stderr.write(
      `Waiting for terminal ${start.id}. If interrupted, continue with: ${resume} (the command keeps running; do not run it again).\n`,
    )
  }
  let node = start
  let interval = POLL_MIN_MS
  let unreachableSince: number | null = null
  /**
   * Output already on screen when the wait starts never matches (a restarted dev server), unless
   * the session had already ended: then nothing new can come and the whole output answers.
   */
  let baseline: OutputBaseline | null =
    options.wholeOutput || start.terminal.state !== 'running' ? WHOLE_OUTPUT : null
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
        [`opencove terminal get --node ${node.id}`],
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
    if (options.until.kind === 'output') {
      let lines: string[] | null = null
      let full = false
      try {
        ;({ lines, full } = await readTerminalLines(ctx, node, true))
        unreachableSince = null
      } catch (error) {
        unreachable(error)
      }
      if (lines !== null && baseline === null && node.terminal.state === 'running') {
        baseline = { count: lines.length, last: lines.at(-1) }
      } else if (lines !== null) {
        const pattern = options.until.pattern
        const matched = linesAfter(
          lines,
          baseline ?? { count: lines.length, last: lines.at(-1) },
          full,
        ).find(line => pattern.test(line))
        if (matched !== undefined) {
          return { ...terminalResult(node), matched }
        }
        if (node.terminal.state !== 'running') {
          return {
            ...terminalResult(node),
            matched: null,
            outputTail: lines.slice(-OUTPUT_TAIL_LINES),
          }
        }
        // These lines are read: the next read looks only at what comes after them.
        baseline = { count: lines.length, last: lines.at(-1) }
      }
    } else if (node.terminal.state === 'exited') {
      return { ...terminalResult(node), outputTail: await outputTail(ctx, node) }
    } else if (node.terminal.state === 'unknown') {
      // Not observable by this Worker and no recorded end: say so instead of waiting forever.
      return { ...terminalResult(node), reason: 'session_not_observed' }
    }
    if (Date.now() >= deadline) {
      throw new CliError(
        'terminal.wait_timeout',
        124,
        'Timed out waiting for the terminal. It is still running and nothing was sent to it.',
        `Keep waiting: ${resume}`,
        { reason: 'wait_timeout', next: [options.resumeCommand], lastKnown: terminalResult(node) },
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
        'Terminal wait interrupted. The terminal keeps running.',
        `Resume: ${resume}`,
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
  const value = result as { state?: string; exitCode?: number | null; matched?: string | null }
  if (value.matched !== undefined) {
    return value.matched === null ? 1 : 0
  }
  return value.state === 'exited' && value.exitCode === 0 ? 0 : 1
}
