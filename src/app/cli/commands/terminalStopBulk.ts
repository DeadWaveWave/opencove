import type { CommandContext, OptionSpec } from '../core/command'
import { CliError, usage } from '../core/errors'
import {
  bulkOutput,
  bulkResult,
  kindFilterOptions,
  rowError,
  selectTargets,
  usesKindFilter,
  validateBulkFilter,
  type BulkRow,
} from './bulkSelection'
import { readTerminalNode, type TerminalNode } from './terminalRun'

/** Options terminal stop adds for several terminals or a filter. */
export const terminalStopBulkOptions: Record<string, OptionSpec> = {
  ...kindFilterOptions('terminal'),
  'dry-run': { type: 'boolean', description: 'Report without stopping' },
  'including-self': {
    type: 'boolean',
    description: 'Allow your own terminal',
  },
}

export const terminalStopBulkRender = bulkOutput(['state'])

/** Several terminals, a filter or a dry run: one row per terminal. */
export const isBulkTerminalStop = (o: Record<string, unknown>) =>
  usesKindFilter(o) || o['dry-run'] === true || [o.node ?? []].flat().length !== 1

export function validateBulkTerminalStop(o: Record<string, unknown>): void {
  if (o.node === undefined && !usesKindFilter(o)) {
    usage(
      'Choose what to stop: --node <selector> (repeatable), or a filter such as --state running --all.',
      'Preview a filtered stop with --dry-run.',
    )
  }
  if (o.node === undefined) {
    validateBulkFilter(o, 'terminal stop', [], 'terminal')
  }
}

const row = (node: TerminalNode, changed: boolean): BulkRow => ({
  target: node.id,
  ok: true,
  changed,
  node: { id: node.id, kind: node.kind, title: node.title },
  state: node.terminal.state,
})

async function callerNode(ctx: CommandContext): Promise<string | null> {
  return ctx.io.env.OPENCOVE_ENV === '1'
    ? await ctx.self('node')
    : ((await ctx.whoami()).nodeId ?? null)
}

/**
 * Read every target first, refuse a set holding the caller's own terminal before any stop
 * (same refusal as node delete), then stop the running ones in order, one request each.
 */
export async function executeBulkTerminalStop(ctx: CommandContext) {
  const dryRun = ctx.options['dry-run'] === true
  const { ids, selection } = await selectTargets(ctx, 'stop', { kind: 'terminal' })
  const read: Array<{ node: TerminalNode } | { failed: BulkRow }> = []
  for (const id of ids) {
    try {
      // eslint-disable-next-line no-await-in-loop -- Every target is read before any stop.
      read.push({ node: await readTerminalNode(ctx, id) })
    } catch (error) {
      read.push({ failed: { target: id, ok: false, changed: false, error: rowError(error) } })
    }
  }
  const nodes = read.flatMap(item => ('node' in item ? [item.node] : []))
  const running = (node: TerminalNode) =>
    node.terminal.state === 'running' && !!node.terminal.sessionId
  const me = await callerNode(ctx)
  const mine = nodes.find(node => node.id === me && running(node))
  if (mine && !dryRun && !ctx.options['including-self']) {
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
    if (!running(item) || dryRun) {
      rows.push(row(item, dryRun && running(item)))
      continue
    }
    try {
      const { id, terminal } = item
      // eslint-disable-next-line no-await-in-loop -- Stops go out in order, one per terminal.
      await ctx.invoke(
        'session.stopNode',
        { nodeId: id, sessionId: terminal.sessionId },
        {
          timeoutMs: 20_000,
        },
      )
      // eslint-disable-next-line no-await-in-loop
      rows.push(row(await readTerminalNode(ctx, id), true))
    } catch (error) {
      rows.push({ ...row(item, false), ok: false, error: rowError(error) })
    }
  }
  return {
    ...bulkResult(rows, { dryRun, selection }),
    ...(dryRun ? { requiresIncludingSelf: !!mine } : {}),
  }
}
