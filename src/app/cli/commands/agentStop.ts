import type { DeleteNodeResult, GetNodeResult } from '../../../shared/contracts/dto/nodeControl'
import { shellWord } from '../core/shellWord'
import type { ControlSurfaceCapabilitiesResult } from '../../../shared/contracts/dto'
import { defineCommand, type CommandContext } from '../core/command'
import { CliError, usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import { stringOption } from './nodes'
import { taskStatusAfterAgentRemoval } from '../../../shared/contracts/taskAgentRelease'
import {
  bulkExitCode,
  bulkOutput,
  BulkProgress,
  bulkResult,
  kindFilterOptions,
  notChanged,
  selectionExpectations,
  selectTargets,
  usesKindFilter,
  validateBulkFilter,
  type BulkRow,
} from './bulkSelection'

const AGENT_STOP_MAX_TARGETS = 50

/** Several agents or a filter: one close for every agent, one row per target; --dry-run never decides. */
const bulkForm = (o: Record<string, unknown>) =>
  usesKindFilter(o) || [o.node ?? []].flat().length !== 1

function notAnAgent(node: GetNodeResult['node'], nodeId: string): CliError {
  if (node.kind === 'terminal') {
    return new CliError(
      'node.unsupported_operation',
      1,
      `${JSON.stringify(node.title)} is a terminal window; agent stop closes agent windows only. Nothing was changed.`,
      'The first next command ends its process and keeps the window; the second removes the window.',
      undefined,
      undefined,
      [
        `opencove terminal stop --node ${shellWord(nodeId)}`,
        `opencove node delete --node ${shellWord(nodeId)}`,
      ],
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
    // One close path, shared with node delete: the Worker checks the whole set, then closes it,
    // keeping every agent that no longer matches the selection (a failed row).
    const deleted = (await ctx.invoke('node.delete', {
      nodeIds: agents,
      ...(dryRun ? { dryRun: true } : {}),
      ...(ctx.options['including-self'] ? { includingSelf: true } : {}),
      ...(await selectionExpectations(ctx, 'node.delete', selection, { kind: 'agent' })),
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
        ...(result.session ? { session: result.session } : {}),
        // eslint-disable-next-line no-await-in-loop -- One read per closed agent's task.
        task: result.ok ? await linkedTaskAfterClose(ctx, deleted, index, dryRun) : null,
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

type StoppedTask = {
  id: string
  title: string
  /** The status before the close (the Worker's fact) and after it; null where it is not known. */
  status: { from: string | null; to: string | null }
}

/**
 * Closing an agent puts a linked task that was in progress back to todo. Both runs report the
 * task's status change: the real run reads the task after the close, the dry run applies the same
 * rule the close applies to the status before, so a dry run and the real run on the same state
 * report the same values. A failed read is not a failed close: it reports the id with what is
 * known.
 */
async function linkedTaskAfterClose(
  ctx: CommandContext,
  result: DeleteNodeResult,
  index = 0,
  dryRun = false,
): Promise<StoppedTask | null> {
  const described = result.results?.[index]?.node
  const taskId = described?.linkedTaskId
  if (!taskId) {
    return null
  }
  const reported = described.linkedTaskStatus
  let read: { title: string; status: string | null } | undefined
  try {
    const { node } = (await ctx.invoke(
      'node.get',
      { nodeId: taskId },
      { fresh: true },
    )) as GetNodeResult
    const data = node.data as { status?: unknown } | undefined
    read = { title: node.title, status: typeof data?.status === 'string' ? data.status : null }
  } catch {
    read = undefined
  }
  // An older Worker does not report the status before: in a dry run nothing changed yet.
  const from = reported !== undefined ? reported : dryRun ? (read?.status ?? null) : null
  const to = dryRun
    ? from === null
      ? null
      : taskStatusAfterAgentRemoval(from)
    : (read?.status ?? null)
  return { id: taskId, title: read?.title ?? '', status: { from, to } }
}

/** The title of the agent a single-target dry run read, for its clause (the result has the id). */
const previewedTitles = new WeakMap<object, string>()

/** What the real single-target run would do, for the one dry-run sentence (core/dryRun.ts). */
function dryRunClause(value: unknown): string | undefined {
  const title = value && typeof value === 'object' ? previewedTitles.get(value) : undefined
  if (title === undefined) {
    return undefined
  }
  const task = (value as { task?: StoppedTask | null }).task
  const close = `would close agent ${JSON.stringify(title)}`
  if (!task?.status.to) {
    return close
  }
  const name = JSON.stringify(task.title || task.id)
  return task.status.from === task.status.to
    ? `${close}; task ${name} stays ${task.status.to}`
    : `${close}; task ${name} would go back to ${task.status.to}`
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
    'session',
    'task',
    'dryRun',
    'requiresIncludingSelf',
  ],
  {
    changed: true,
    nodeId: 'node-123',
    sessionId: 'session-123',
    closed: true,
    runtimeCleanup: { attempted: true, ok: true },
    task: { id: 'node-456', title: 'Review', status: { from: 'doing', to: 'todo' } },
  },
)

const bulkStopRender = bulkOutput([
  'session',
  'task',
  'task.id',
  'task.title',
  'task.status',
  'task.status.from',
  'task.status.to',
])

export const agentStopCommand = defineCommand({
  path: ['agent', 'stop'],
  connect: true,
  mutation: true,
  summary: 'Close agent windows; their sessions end and are not resumed',
  description:
    'Closes the window, the same as Close in the app (exited agents too). Terminals are refused (terminal stop). A linked task in progress goes back to todo: run task done first if it is finished. Replies stay readable by full ID for 30 days. Close only agents you started or were asked to.',
  options: {
    node: {
      ...stringOption('Node ID'),
      multiple: true,
      description: 'Agent to close; repeat for several',
      conflicts: ['state', 'title', 'spawned-by', 'root-canvas', 'all'],
    },
    ...kindFilterOptions('agent'),
    'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
    'including-self': {
      type: 'boolean',
      description: 'Allow it to include your own node (ends your session)',
    },
  },
  examples: [
    'opencove agent stop --node Lead',
    'opencove agent stop --node node-123 --node node-456',
    'opencove agent stop --spawned-by @self --all --dry-run',
  ],
  selectRender: ({ options: o }) => (bulkForm(o) ? bulkStopRender : singleStopRender),
  dryRunClause,
  exitCode: bulkExitCode,
  validateBeforeConnect: ({ options: o }, env) => {
    if (o.node === undefined && !usesKindFilter(o)) {
      usage(
        'Choose what to stop: --node <selector> (repeatable), or a filter such as --spawned-by @self --all.',
        'Preview a filtered stop with --dry-run.',
      )
    }
    if (o.node === undefined) {
      validateBulkFilter(o, env, 'agent stop', [], 'agent')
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
    const dryRun = ctx.options['dry-run'] === true
    // One close path: the Worker's node.delete, shared with every other way a window is removed.
    const deleted = (await ctx.invoke('node.delete', {
      nodeId,
      ...(dryRun ? { dryRun: true } : {}),
      ...(ctx.options['including-self'] ? { includingSelf: true } : {}),
    })) as DeleteNodeResult
    if (dryRun) {
      // Every field is what the real run would return; dryRun says nothing was closed yet. Your
      // own window without --including-self: the real run is refused, so nothing would close.
      const refused =
        deleted.requiresIncludingSelf === true && ctx.options['including-self'] !== true
      const preview = {
        dryRun: true,
        changed: refused ? false : (deleted.results?.[0]?.changed ?? true),
        nodeId,
        sessionId: node.sessionId ?? null,
        closed: !refused,
        requiresIncludingSelf: deleted.requiresIncludingSelf === true,
        task: refused ? null : await linkedTaskAfterClose(ctx, deleted, 0, true),
        warnings: deleted.warnings ?? [],
      }
      previewedTitles.set(preview, node.title || nodeId)
      return preview
    }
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
      ...(deleted.session ? { session: deleted.session } : {}),
      task,
      ...(deleted.warnings?.length ? { warnings: deleted.warnings } : {}),
    }
  },
})
