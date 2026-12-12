import type { DeleteNodeResult, GetNodeResult } from '../../../shared/contracts/dto/nodeControl'
import { shellWord } from '../core/shellWord'
import type { ControlSurfaceCapabilitiesResult } from '../../../shared/contracts/dto'
import { defineCommand, type CommandContext } from '../core/command'
import { CliError, usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import { stringOption } from './nodes'
import {
  bulkExitCode,
  bulkOutput,
  BulkProgress,
  bulkResult,
  kindFilterOptions,
  notChanged,
  selectTargets,
  usesKindFilter,
  validateBulkFilter,
  type BulkRow,
} from './bulkSelection'

const AGENT_STOP_MAX_TARGETS = 50

/** Several agents, a filter or a dry run: one close for every agent, one row per target. */
const bulkForm = (o: Record<string, unknown>) =>
  usesKindFilter(o) || o['dry-run'] === true || [o.node ?? []].flat().length !== 1

function notAnAgent(node: GetNodeResult['node'], nodeId: string): CliError {
  if (node.kind === 'terminal') {
    return new CliError(
      'node.unsupported_operation',
      1,
      `${JSON.stringify(node.title)} is a terminal window; agent stop closes agent windows only, and closing a terminal also ends its shell.`,
      'To close it anyway, delete the node.',
      undefined,
      undefined,
      [`opencove node delete --node ${shellWord(nodeId)}`],
    )
  }
  return new CliError(
    'agent.not_found',
    1,
    `${JSON.stringify(node.title)} is not an agent window.`,
    undefined,
    undefined,
    undefined,
    ['opencove agent list'],
  )
}

async function executeBulkStop(ctx: CommandContext) {
  const dryRun = ctx.options['dry-run'] === true
  const { ids, selection } = await selectTargets(ctx, 'stop', { kind: 'agent' })
  const rows = new Map<string, BulkRow>()
  // Reads only before the one close: a lost Worker fails the command with nothing changed.
  const progress = new BulkProgress(notChanged('agent.stop_not_sent'))
  const agents: string[] = []
  for (const id of ids) {
    if (selection) {
      agents.push(id)
      continue
    }
    let summary: BulkRow['node']
    try {
      // eslint-disable-next-line no-await-in-loop -- Kinds are checked before the one close.
      const { node } = (await ctx.invoke(
        'node.get',
        { nodeId: id },
        { fresh: true },
      )) as GetNodeResult
      summary = { id, kind: node.kind, title: node.title }
      if (node.kind !== 'agent') {
        throw notAnAgent(node, id)
      }
      agents.push(id)
    } catch (error) {
      rows.set(id, {
        target: id,
        ok: false,
        changed: false,
        ...(summary ? { node: summary } : {}),
        error: progress.fail(error),
      })
    }
  }
  if (agents.length > AGENT_STOP_MAX_TARGETS) {
    throw new CliError(
      'common.invalid_input',
      2,
      `The selection holds ${agents.length} agents; agent stop closes up to ${AGENT_STOP_MAX_TARGETS} at once. Nothing was changed.`,
      'Narrow it with --state, --title or --spawned-by.',
    )
  }
  let revision: number | undefined
  let warnings: string[] = []
  let requiresIncludingSelf = false
  if (agents.length) {
    // One close path, shared with node delete: the Worker checks the whole set, then closes it.
    const deleted = (await ctx.invoke('node.delete', {
      nodeIds: agents,
      ...(dryRun ? { dryRun: true } : {}),
      ...(ctx.options['including-self'] ? { includingSelf: true } : {}),
    })) as DeleteNodeResult
    revision = deleted.revision
    warnings = deleted.warnings ?? []
    requiresIncludingSelf = deleted.requiresIncludingSelf === true
    for (const [index, result] of (deleted.results ?? []).entries()) {
      const node = result.node
      rows.set(result.target, {
        target: result.target,
        ok: result.ok,
        changed: result.changed,
        ...(node ? { node: { id: node.id, kind: node.kind, title: node.title } } : {}),
        ...(result.error ? { error: result.error } : {}),
        // eslint-disable-next-line no-await-in-loop -- One read per closed agent's task.
        task: result.ok ? await linkedTaskAfterClose(ctx, deleted, index) : null,
      })
    }
  }
  const ordered = ids.flatMap(id => rows.get(id) ?? [])
  return {
    ...bulkResult(ordered, { dryRun, revision, warnings, selection, ctx }),
    ...(dryRun ? { requiresIncludingSelf } : {}),
  }
}

/** The window is already gone: an unreadable answer must not turn the close into a failure. */
async function workerKeepsRepliesAfterClose(ctx: CommandContext): Promise<boolean> {
  try {
    const result = (await ctx.invoke('system.capabilities', {})) as ControlSurfaceCapabilitiesResult
    return result.features?.agentHistoryAfterCloseV1 === true
  } catch {
    return true
  }
}

type StoppedTask = { id: string; title: string; status: string | null }

/**
 * Closing an agent puts a linked task that was in progress back to todo: report the task as it is
 * after the close. A failed read is not a failed close, so it reports the id with status null.
 */
async function linkedTaskAfterClose(
  ctx: CommandContext,
  result: DeleteNodeResult,
  index = 0,
): Promise<StoppedTask | null> {
  const taskId = result.results?.[index]?.node?.linkedTaskId
  if (!taskId) {
    return null
  }
  try {
    const { node } = (await ctx.invoke(
      'node.get',
      { nodeId: taskId },
      { fresh: true },
    )) as GetNodeResult
    const data = node.data as { status?: unknown } | undefined
    const status = typeof data?.status === 'string' ? data.status : null
    return { id: node.id, title: node.title, status }
  } catch {
    return { id: taskId, title: '', status: null }
  }
}

const singleStopRender = declaredOutput(
  [
    'changed',
    'nodeId',
    'sessionId',
    'closed',
    'runtimeCleanup',
    'runtimeCleanup.attempted',
    'runtimeCleanup.ok',
    'task',
  ],
  {
    changed: true,
    nodeId: 'node-123',
    sessionId: 'session-123',
    closed: true,
    runtimeCleanup: { attempted: true, ok: true },
    task: { id: 'node-456', title: 'Review', status: 'todo' },
  },
)

const bulkStopRender = bulkOutput(['task', 'task.id', 'task.title', 'task.status'])

export const agentStopCommand = defineCommand({
  path: ['agent', 'stop'],
  connect: true,
  mutation: true,
  summary: 'Close an agent window',
  description: [
    'Close an agent window, the same as Close in the app: the node and its process end and the next start does not resume it. Its replies stay readable by full node ID for 30 days each (opencove agent read --node <id>). Terminals are refused: closing a terminal also ends its shell, so run opencove node delete --node <id> to do that on purpose.',
    'task is the linked task after the close ({id, title, status}: one in progress goes back to todo) or null. An exited agent is closed too. An unconfirmed process stop: stderr notice, exit 0. Several agents (repeat --node, or filters with --all, in your Space) close in one write, one row each. Close only agents you started or were asked to.',
  ].join('\n\n'),
  options: {
    node: {
      ...stringOption('Node ID'),
      multiple: true,
      description: 'Select an agent; repeat for several',
      conflicts: ['state', 'title', 'spawned-by', 'root-canvas', 'all'],
    },
    ...kindFilterOptions('agent'),
    'dry-run': { type: 'boolean', description: 'Report without closing' },
    'including-self': {
      type: 'boolean',
      description: 'Allow closing your own agent window',
    },
  },
  examples: [
    'opencove agent stop --node "Lead"',
    'opencove agent stop --spawned-by @self --all --dry-run',
  ],
  selectRender: ({ options: o }) => (bulkForm(o) ? bulkStopRender : singleStopRender),
  exitCode: bulkExitCode,
  validateBeforeConnect: ({ options: o }) => {
    if (o.node === undefined && !usesKindFilter(o)) {
      usage(
        'Choose what to stop: --node <selector> (repeatable), or a filter such as --spawned-by @self --all.',
        'Preview a filtered stop with --dry-run.',
      )
    }
    if (o.node === undefined) {
      validateBulkFilter(o, 'agent stop', [], 'agent')
    }
  },
  render: singleStopRender,
  async execute(ctx) {
    if (bulkForm(ctx.options)) {
      return executeBulkStop(ctx)
    }
    const nodeId = String([ctx.options.node].flat()[0])
    const { node } = (await ctx.invoke('node.get', { nodeId }, { fresh: true })) as GetNodeResult
    if (node.kind !== 'agent') {
      throw notAnAgent(node, nodeId)
    }
    // One close path: the Worker's node.delete, shared with every other way a window is removed.
    const deleted = (await ctx.invoke('node.delete', {
      nodeId,
      ...(ctx.options['including-self'] ? { includingSelf: true } : {}),
    })) as DeleteNodeResult
    const { runtimeCleanup } = deleted
    if (runtimeCleanup?.attempted && !runtimeCleanup.ok) {
      ctx.io.stderr.write(
        'Notice: the window was closed, but OpenCove could not confirm that its agent process stopped.\n',
      )
    }
    if (!(await workerKeepsRepliesAfterClose(ctx))) {
      ctx.io.stderr.write(
        'Notice: this OpenCove Worker is older than the CLI; the closed window’s replies may not stay readable.\n',
      )
    }
    const task = await linkedTaskAfterClose(ctx, deleted)
    // The window is always removed, even when its process had already ended: changed is true.
    return {
      changed: true,
      nodeId,
      sessionId: node.sessionId ?? null,
      closed: true,
      runtimeCleanup,
      task,
      ...(deleted.warnings?.length ? { warnings: deleted.warnings } : {}),
    }
  },
})
