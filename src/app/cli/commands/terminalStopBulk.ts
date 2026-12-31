import { readUnknownOutcome } from '../../../shared/errors/unknownOutcome'
import type { CommandContext, OptionSpec } from '../core/command'
import { CliError, usage } from '../core/errors'
import { commandLine } from '../core/shellWord'
import {
  BulkProgress,
  STOP_NOT_CONFIRMED,
  bulkOutput,
  bulkResult,
  kindFilterOptions,
  notChanged,
  selectTargets,
  selectionExpectations,
  type SelectionExpectations,
  usesKindFilter,
  validateBulkFilter,
  type BulkRow,
} from './bulkSelection'
import { readTerminalNode, terminalResult, type TerminalNode } from './terminalRun'
import type { CliIo } from '../core/io'

/** Options terminal stop adds for several terminals or a filter. */
export const terminalStopBulkOptions: Record<string, OptionSpec> = {
  ...kindFilterOptions('terminal'),
  'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
  'including-self': {
    type: 'boolean',
    description: 'Allow your own terminal (ends your session)',
  },
}

export const terminalStopBulkRender = bulkOutput(['state', 'stopped', 'exitCode'])

/** Several terminals or a filter: one row per terminal; --dry-run never decides the shape. */
export const isBulkTerminalStop = (o: Record<string, unknown>) =>
  usesKindFilter(o) || [o.node ?? []].flat().length !== 1

export function validateBulkTerminalStop(o: Record<string, unknown>, env: CliIo['env']): void {
  if (o.node === undefined && !usesKindFilter(o)) {
    usage(
      'Choose what to stop: --node <selector> (repeatable), or a filter such as --state running --all.',
      'Preview a filtered stop with --dry-run.',
    )
  }
  if (o.node === undefined) {
    validateBulkFilter(o, env, 'terminal stop', [], 'terminal')
  }
}

const row = (node: TerminalNode, changed: boolean, stopped = false): BulkRow => ({
  target: node.id,
  ok: true,
  changed,
  node: { id: node.id, kind: node.kind, title: node.title },
  state: node.terminal.state,
  // Carried wherever state is: a terminal an earlier stop ended says so too.
  ...(node.terminal.stopped ? { stopped: true } : {}),
  ...(stopped ? stopFacts(node) : {}),
})

const STOP_SETTLE_MS = 3_000

/**
 * What a stop did to the process: stopped, and the exit code only when it is the process's own
 * (a killed process has none; the Worker reports null rather than a made-up 0).
 */
export function stopFacts(node: TerminalNode): { stopped: true; exitCode: number | null } {
  return { stopped: true, exitCode: node.terminal.exitCode }
}

/**
 * Stop one running terminal and read it back once its end is recorded (or after a short
 * settle), so the reported state is the one a following list shows. The Worker refuses the
 * caller's own terminal unless `includingSelf`. A stop that the other Worker did not confirm is a
 * stop only when the terminal is seen to have ended.
 */
export async function stopAndSettle(
  ctx: CommandContext,
  node: TerminalNode,
  includingSelf: boolean,
  expected: SelectionExpectations = {},
): Promise<TerminalNode> {
  const answer = (await ctx.invoke(
    'session.stopNode',
    {
      nodeId: node.id,
      sessionId: node.terminal.sessionId,
      ...(includingSelf ? { includingSelf: true } : {}),
      ...expected,
    },
    { timeoutMs: 20_000 },
  )) as { stopped?: boolean } | null
  const confirmed = answer?.stopped !== false
  let read = node
  const settleBy = Date.now() + STOP_SETTLE_MS
  while (read.terminal.state === 'running' && Date.now() < settleBy) {
    // eslint-disable-next-line no-await-in-loop -- Poll the recorded end, one read at a time.
    await new Promise(resolve => setTimeout(resolve, 100))
    try {
      // eslint-disable-next-line no-await-in-loop
      read = await readTerminalNode(ctx, node.id)
    } catch {
      // The stop went through; an unreadable end is reported as not observed, never as running.
      read = { ...read, terminal: { ...read.terminal, state: 'unknown', exitCode: null } }
    }
  }
  if (!confirmed && read.terminal.state !== 'exited') {
    throw stopNotConfirmed(node, answer)
  }
  return read
}

function stopNotConfirmed(node: TerminalNode, answer: unknown): CliError {
  return new CliError(
    'terminal.kill_failed',
    1,
    `The other Worker did not confirm that it stopped ${node.id}: the terminal may still run.`,
    'Read the terminal before stopping it again.',
    {
      reason: STOP_NOT_CONFIRMED,
      nodeId: node.id,
      ...(readUnknownOutcome({ details: answer }) ?? {}),
    },
    undefined,
    [commandLine('opencove', 'terminal', 'get', '--node', node.id)],
  )
}

async function callerNode(ctx: CommandContext): Promise<string | null> {
  return ctx.io.env.OPENCOVE_ENV === '1'
    ? await ctx.self('node')
    : ((await ctx.whoami()).nodeId ?? null)
}

const isRunning = (node: TerminalNode) =>
  node.terminal.state === 'running' && !!node.terminal.sessionId

/**
 * The Worker's answer to the stop without the stop: a preview is refused where the run would be
 * (a session the caller may not end, a binding that changed). The caller's own terminal is asked
 * for with includingSelf, since a preview reports that need instead of failing on it.
 */
async function probeStop(
  ctx: CommandContext,
  node: TerminalNode,
  expected: SelectionExpectations = {},
): Promise<void> {
  await ctx.invoke('session.stopNode', {
    nodeId: node.id,
    sessionId: node.terminal.sessionId,
    includingSelf: true,
    dryRun: true,
    ...expected,
  })
}

/**
 * `terminal stop --node X --dry-run`: the single result, nothing stopped. changed is what the
 * real run would do (stop a running terminal); requiresIncludingSelf says the real run on your
 * own terminal needs --including-self.
 */
export async function previewTerminalStop(ctx: CommandContext, node: TerminalNode) {
  const running = isRunning(node)
  if (running) {
    await probeStop(ctx, node)
  }
  return {
    changed: running,
    dryRun: true,
    ...terminalResult(node),
    requiresIncludingSelf: running && (await callerNode(ctx)) === node.id,
    warnings: node.terminal.state === 'unknown' ? ['session_not_observed'] : [],
  }
}

/**
 * Read every target first, refuse a set holding the caller's own terminal before any stop
 * (same refusal as node delete; the Worker also refuses each request for it), then stop the
 * running ones in order, one request each. A stop that went through is never lost from the
 * result: a later failure is a row and the rest are not-sent rows (BulkProgress).
 */
export async function executeBulkTerminalStop(ctx: CommandContext) {
  const dryRun = ctx.options['dry-run'] === true
  const includingSelf = ctx.options['including-self'] === true
  const { ids, selection } = await selectTargets(ctx, 'stop', { kind: 'terminal' })
  // What the caller selected with goes with every stop: a terminal renamed, moved to another
  // Space or ended since it was listed is refused by the Worker and reported, never stopped.
  const expected = await selectionExpectations(ctx, 'session.stopNode', selection, {
    kind: 'terminal',
  })
  const progress = new BulkProgress(notChanged('terminal.stop_not_sent'))
  const read: Array<{ node: TerminalNode } | { failed: BulkRow }> = []
  for (const id of ids) {
    try {
      // eslint-disable-next-line no-await-in-loop -- Every target is read before any stop.
      read.push({ node: await readTerminalNode(ctx, id) })
    } catch (error) {
      read.push({ failed: { target: id, ok: false, changed: false, error: progress.fail(error) } })
    }
  }
  const nodes = read.flatMap(item => ('node' in item ? [item.node] : []))
  const running = isRunning
  const me = await callerNode(ctx)
  const mine = nodes.find(node => node.id === me && running(node))
  if (mine && !dryRun && !includingSelf) {
    throw new CliError(
      'common.invalid_input',
      2,
      `The selection contains your own terminal (${mine.id}); stopping it would end you. Nothing was changed.`,
      undefined,
      { reason: 'including_self_required', nodeId: mine.id },
    )
  }
  const rows: BulkRow[] = []
  for (const entry of read) {
    if ('failed' in entry) {
      rows.push(entry.failed)
      continue
    }
    const item = entry.node
    const summary = { id: item.id, kind: item.kind, title: item.title }
    if (progress.halted) {
      rows.push(progress.notSent(item.id, summary))
      continue
    }
    if (!running(item)) {
      rows.push(row(item, false))
      continue
    }
    if (dryRun) {
      try {
        // eslint-disable-next-line no-await-in-loop -- Asked in the order the stops would go out.
        await probeStop(ctx, item, expected)
        // Counted as the stop it stands for, so a later refusal is reported as the run reports it.
        progress.commit()
        rows.push(row(item, true))
      } catch (error) {
        rows.push({ ...row(item, false), ok: false, error: progress.fail(error) })
      }
      continue
    }
    try {
      // eslint-disable-next-line no-await-in-loop -- Stops go out in order, one per terminal.
      const stopped = await stopAndSettle(ctx, item, includingSelf, expected)
      progress.commit()
      rows.push(row(stopped, true, true))
    } catch (error) {
      rows.push({ ...row(item, false), ok: false, error: progress.fail(error) })
    }
  }
  return {
    ...bulkResult(rows, { dryRun, selection, ctx }),
    ...(dryRun ? { requiresIncludingSelf: !!mine } : {}),
  }
}
