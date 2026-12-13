import { randomUUID } from 'node:crypto'
import type {
  CanvasNodeSummaryDto,
  DeleteNodeInput,
  DeleteNodeResult,
  DeleteNodeTargetDto,
  DeleteNodeTargetResult,
} from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import {
  persistNodeControlState,
  replaceNodeControlWorkspace,
  requireNodeControlState,
  type NodeControlAppState,
  type NodeControlAppStateStore,
  type NodeControlNode,
  type NodeControlWorkspace,
} from './nodeControlState'
import {
  createTaskAgentSessionRecord,
  type TaskAgentSessionRecordTarget,
} from '../../domain/taskAgentSessionRecord'
import { findNodeForNodeControl, toCanvasNodeDetail, toCanvasNodeSummary } from './nodeDtos'
import { planNodeRemoval, type NodeRemovalShape } from '../../domain/nodeRemovalPlan'
import type { NodeControlRuntimeDeps } from './nodeControlUseCases'
import { isNodeSessionLive, sessionMayBeLive } from './nodeSessionLive'
import { assertNodeTargetMatches, nodeTargetMismatch } from './nodeTargetExpectations'
import {
  grantTargetRefusal,
  grantTargetRefusalDetails,
  type EndSessionRule,
} from '../../../../shared/errors/grantTargetRefusal'

type DeleteRuntime = Pick<
  NodeControlRuntimeDeps,
  'killSession' | 'cleanupManagedSession' | 'closeWebsiteNode' | 'closePluginNode'
>

/** What happened to a closed node's session: none was running, it was stopped, or stopping failed. */
export type ClosedNodeSession = 'stopped' | 'none' | 'stop_failed'

export function closedNodeSession(live: boolean, cleanup: { ok: boolean }): ClosedNodeSession {
  if (!live) {
    return 'none'
  }
  return cleanup.ok ? 'stopped' : 'stop_failed'
}

/**
 * Delete 1–50 nodes in one document write, with the same relation clean-up as the app's Close.
 * Unknown targets are reported per target (the single-node form keeps failing with
 * node.not_found). A set containing the caller's own node is refused unless includingSelf.
 */
export async function deleteNodeForNodeControl(options: {
  store: NodeControlAppStateStore
  runtime: DeleteRuntime
  input: DeleteNodeInput
  /** The session grant's own node, when the caller is a canvas session. */
  callerNodeId?: string | null
  /**
   * Whether the caller may end this node's live session; absent means it may (people, Operator
   * level). A refused node is a failed row (the single-node form throws), never written.
   */
  mayEndSession?: EndSessionRule
  assertActive?: () => void
  now: Date
}): Promise<DeleteNodeResult> {
  const { input } = options
  const single = input.nodeIds === undefined
  const targets = input.nodeIds ?? [input.nodeId ?? '']
  // One snapshot, one compare-and-set write: a concurrent writer makes this delete fail, never
  // replay, so nothing is stopped for a node another writer still holds.
  const expectedRevision = await options.store.readAppStateRevision()
  const state = requireNodeControlState(await options.store.readAppState())
  const described = describeTargets(state, targets, options.store)
  if (single && !described[0].summary) {
    throw createAppError('node.not_found')
  }
  if (single) {
    assertNodeTargetMatches(described[0].summary!, input)
  }
  const matched = refuseChangedTargets(described, input)
  const planned = await refuseForeignSessions(matched, options.mayEndSession, nodeId => {
    const found = findNodeForNodeControl(state.workspaces, nodeId)
    return !!found && sessionMayBeLive(found.node, options.store.observeTerminalRun)
  })
  if (single && !planned[0].ok) {
    throw grantTargetRefusal(options.mayEndSession?.refusal ?? 'end_session', 'node.delete', {
      nodeId: planned[0].node?.id,
    })
  }
  const callerNodeId = options.callerNodeId ?? null
  const requiresIncludingSelf =
    callerNodeId !== null && planned.some(item => item.node?.id === callerNodeId)

  if (input.dryRun) {
    // A preview reports what the real run would change; dryRun says nothing was written.
    const results = planned.map(item => (item.ok ? { ...item, changed: true } : item))
    return withSingleFields(single, {
      changed: results.filter(item => item.changed).length,
      failed: results.filter(item => !item.ok).length,
      dryRun: true,
      requiresIncludingSelf,
      revision: expectedRevision,
      results,
      warnings: [],
    })
  }
  if (requiresIncludingSelf && !input.includingSelf) {
    throw selfDeleteError(callerNodeId)
  }

  let next = state
  const removed: { node: NodeControlNode; managed: boolean; live: boolean }[] = []
  for (const result of planned) {
    const found =
      result.ok && result.node ? findNodeForNodeControl(next.workspaces, result.node.id) : null
    if (!found) {
      continue
    }
    // Read before the write: ownership is gone once the node is.
    removed.push({
      node: found.node,
      managed: options.store.isManagedNode?.(found.node.id) ?? false,
      live: result.node?.runningSession ?? false,
    })
    next = replaceNodeControlWorkspace(
      next,
      removeNodeWithRelations(found.workspace, found.node, options.now),
    )
  }
  options.assertActive?.()
  const revision = await persistNodeControlState(options.store, next, expectedRevision)
  const committed = { results: planned, removed, revision }

  const warnings: string[] = []
  const cleanupById = new Map<
    string,
    { cleanup: { attempted: boolean; ok: boolean }; session: ClosedNodeSession }
  >()
  for (const { node, managed, live } of committed.removed) {
    // eslint-disable-next-line no-await-in-loop -- Stop runtimes one at a time, as Close does.
    const cleanup = await stopRemovedNodeRuntime(node, managed, options.runtime)
    cleanupById.set(node.id, { cleanup, session: closedNodeSession(live, cleanup) })
    if (!cleanup.ok && !warnings.includes('runtime_stop_failed')) {
      warnings.push('runtime_stop_failed')
    }
  }
  const results = committed.results.map(result => {
    if (!result.ok) {
      return result
    }
    const closed = result.node ? cleanupById.get(result.node.id) : undefined
    return {
      ...result,
      changed: true,
      runtimeCleanup: closed?.cleanup ?? { attempted: false, ok: true },
      session: closed?.session ?? 'none',
    }
  })
  return withSingleFields(single, {
    changed: results.filter(result => result.changed).length,
    failed: results.filter(result => !result.ok).length,
    dryRun: false,
    requiresIncludingSelf,
    revision: committed.revision,
    results,
    warnings,
  })
}

function withSingleFields(single: boolean, result: DeleteNodeResult): DeleteNodeResult {
  const first = result.results[0]
  if (!single || !first?.node) {
    return result
  }
  return {
    ...result,
    projectId: first.node.projectId,
    spaceId: first.node.spaceId,
    nodeId: first.node.id,
    runtimeCleanup: first.runtimeCleanup ?? { attempted: false, ok: true },
    ...(first.session ? { session: first.session } : {}),
  }
}

/**
 * Rows whose node no longer matches what the caller selected it by (kind, Space, state, title),
 * read from the snapshot this delete writes on, become failed rows, never written.
 */
function refuseChangedTargets(
  described: DescribedTarget[],
  input: DeleteNodeInput,
): DeleteNodeTargetResult[] {
  return described.map(({ row, summary }) => {
    const mismatch = row.ok && summary ? nodeTargetMismatch(summary, input) : null
    if (!mismatch) {
      return row
    }
    return {
      ...row,
      ok: false,
      error: {
        code: 'node.unsupported_operation',
        reason: mismatch.reason,
        message: `${mismatch.message} It was not deleted.`,
      },
    }
  })
}

/** Rows whose live session the caller may not end become failed rows, nothing else changes. */
async function refuseForeignSessions(
  rows: DeleteNodeTargetResult[],
  mayEndSession: EndSessionRule | undefined,
  /** For authorization: a session the runtime cannot show ended counts as live. */
  mayBeLive: (nodeId: string) => boolean,
): Promise<DeleteNodeTargetResult[]> {
  if (!mayEndSession) {
    return rows
  }
  return await Promise.all(
    rows.map(async row => {
      if (
        !row.ok ||
        !row.node ||
        !mayBeLive(row.node.id) ||
        (await mayEndSession.allows(row.node.id))
      ) {
        return row
      }
      const details = grantTargetRefusalDetails(mayEndSession.refusal, 'node.delete')
      return {
        ...row,
        ok: false,
        error: { code: 'common.forbidden', reason: details.reason, message: details.message },
      }
    }),
  )
}

/** A target's row, and the summary (as node list shows it) its match is checked on. */
type DescribedTarget = { row: DeleteNodeTargetResult; summary?: CanvasNodeSummaryDto }

function describeTargets(
  state: NodeControlAppState,
  targets: string[],
  store: NodeControlAppStateStore,
): DescribedTarget[] {
  return targets.map(target => {
    const found = findNodeForNodeControl(state.workspaces, target)
    if (!found) {
      return {
        row: {
          target,
          ok: false,
          changed: false,
          error: {
            code: 'node.not_found',
            message: `Node ${JSON.stringify(target)} was not found.`,
          },
        },
      }
    }
    const { node, summary } = describeNode(found, store)
    return { row: { target, ok: true, changed: false, node }, summary }
  })
}

/** Kinds whose whole content lives in the node: a delete returns it so it can be created again. */
const CONTENT_KINDS: ReadonlySet<string> = new Set([
  'note',
  'task',
  'website',
  'document',
  'folder',
])

function describeNode(
  found: NonNullable<ReturnType<typeof findNodeForNodeControl>>,
  store: NodeControlAppStateStore,
): { node: DeleteNodeTargetDto; summary: CanvasNodeSummaryDto } {
  const dto = {
    node: found.node,
    workspace: found.workspace,
    spaceId: found.spaceId,
    observeTerminalRun: store.observeTerminalRun,
  }
  const summary = toCanvasNodeSummary(dto)
  const labelColor = found.node.labelColorOverride
  // The same truth the real run's session report reads (authority uses sessionMayBeLive, which
  // also counts a session the runtime cannot show ended).
  const runningSession = isNodeSessionLive(found.node, store.observeTerminalRun)
  const node: DeleteNodeTargetDto = {
    id: found.node.id,
    kind: summary.kind,
    title: found.node.title,
    projectId: found.workspace.id,
    spaceId: found.spaceId,
    // Where it stood and how it was marked: node create --frame/--color puts it back by hand.
    frame: summary.frame,
    ...(labelColor ? { labelColor } : {}),
    runningSession,
    linkedTaskId: agentTaskId(found.node),
    linkedTaskStatus: linkedTaskStatus(found),
    linkedAgentNodeId: linkedAgentNodeId(found.node),
    // What node get shows in node.data, read from the snapshot the delete writes from.
    ...(CONTENT_KINDS.has(summary.kind) ? { data: toCanvasNodeDetail(dto).data } : {}),
  }
  return { node, summary }
}

/** The status before the removal; the removal itself applies taskStatusAfterAgentRemoval. */
function linkedTaskStatus(found: NonNullable<ReturnType<typeof findNodeForNodeControl>>) {
  const taskId = agentTaskId(found.node)
  const task = taskId ? found.workspace.nodes.find(node => node.id === taskId) : undefined
  if (task?.kind !== 'task') {
    return null
  }
  const status = (task.task as Record<string, unknown> | null | undefined)?.status
  return status === 'todo' || status === 'doing' || status === 'ai_done' || status === 'done'
    ? status
    : null
}

function selfDeleteError(callerNodeId: string) {
  // Not an authorization failure: the caller may delete itself once it says so explicitly.
  return createAppError('common.invalid_input', {
    debugMessage: `The selection contains your own node (${callerNodeId}); deleting it would close you. Nothing was changed. Pass includingSelf (CLI: --including-self) to delete it anyway.`,
    details: { reason: 'including_self_required', nodeId: callerNodeId },
  })
}

/**
 * Stop what a removed node was running, the same way for every removal (node delete, Space
 * archive). Failures are reported, never thrown: the node is already gone from the document.
 */
export async function stopRemovedNodeRuntime(
  node: NodeControlNode,
  managed: boolean,
  runtime: DeleteRuntime,
): Promise<{ attempted: boolean; ok: boolean }> {
  const cleanup = { attempted: false, ok: true }

  if (node.sessionId && !managed) {
    cleanup.attempted = true
    await Promise.resolve(runtime.killSession(node.sessionId)).catch(() => {
      cleanup.ok = false
    })
  } else if (node.sessionId && runtime.cleanupManagedSession) {
    // A managed Claude runtime is stopped by its owner once no node references it; wait for it
    // so the result says what happened to the session.
    cleanup.attempted = true
    await Promise.resolve(runtime.cleanupManagedSession(node.sessionId)).catch(() => {
      cleanup.ok = false
    })
  }

  if (node.kind === 'website' && runtime.closeWebsiteNode) {
    cleanup.attempted = true
    await Promise.resolve(runtime.closeWebsiteNode(node.id)).catch(() => {
      cleanup.ok = false
    })
  }

  if (node.kind === 'plugin' && runtime.closePluginNode) {
    cleanup.attempted = true
    await Promise.resolve(runtime.closePluginNode(node.id)).catch(() => {
      cleanup.ok = false
    })
  }

  return cleanup
}

/** The persisted shape of a node for the shared removal planner. */
const persistedNodeShape: NodeRemovalShape<NodeControlNode> = {
  id: node => node.id,
  kind: node => node.kind,
  agent: node => recordOrNull(node.agent),
  task: node => recordOrNull(node.task),
  withAgent: (node, agent) => ({ ...node, agent: agent as NodeControlNode['agent'] }),
  withTask: (node, task) => ({ ...node, task }),
}

function recordOrNull(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function removeNodeWithRelations(
  workspace: NodeControlWorkspace,
  target: NodeControlNode,
  now: Date,
): NodeControlWorkspace {
  const nowIso = now.toISOString()
  // The same history entry UI Close writes, so Close means one thing wherever it starts.
  const sessionRecord = createTaskAgentSessionRecord(
    { ...target, agent: target.agent as TaskAgentSessionRecordTarget['agent'] },
    nowIso,
    randomUUID,
  )
  return {
    ...workspace,
    nodes: planNodeRemoval(workspace.nodes, target, persistedNodeShape, {
      now: nowIso,
      sessionRecord,
    }),
    collapsedNodeIds: workspace.collapsedNodeIds?.filter(id => id !== target.id),
    spaces: workspace.spaces.map(space => ({
      ...space,
      nodeIds: space.nodeIds.filter(nodeId => nodeId !== target.id),
    })),
  }
}

function linkedAgentNodeId(node: NodeControlNode): string | null {
  const task =
    node.task && typeof node.task === 'object' ? (node.task as Record<string, unknown>) : {}
  return typeof task.linkedAgentNodeId === 'string' ? task.linkedAgentNodeId : null
}

function agentTaskId(node: NodeControlNode): string | null {
  const agent =
    node.agent && typeof node.agent === 'object' ? (node.agent as Record<string, unknown>) : {}
  return typeof agent.taskId === 'string' ? agent.taskId : null
}
