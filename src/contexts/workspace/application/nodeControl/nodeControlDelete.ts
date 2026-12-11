import { randomUUID } from 'node:crypto'
import type {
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
import { findNodeForNodeControl, toCanvasNodeSummary } from './nodeDtos'
import { planNodeRemoval, type NodeRemovalShape } from '../../domain/nodeRemovalPlan'
import type { NodeControlRuntimeDeps } from './nodeControlUseCases'

type DeleteRuntime = Pick<
  NodeControlRuntimeDeps,
  'killSession' | 'closeWebsiteNode' | 'closePluginNode'
>

const LIVE_AGENT_STATUSES = new Set(['running', 'standby', 'waiting', 'restoring'])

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
  const planned = describeTargets(state, targets, options.store)
  if (single && !planned[0].node) {
    throw createAppError('node.not_found')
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
  const removed: { node: NodeControlNode; managed: boolean }[] = []
  for (const result of planned) {
    const found = result.node ? findNodeForNodeControl(next.workspaces, result.node.id) : null
    if (!found) {
      continue
    }
    // Read before the write: ownership is gone once the node is.
    removed.push({
      node: found.node,
      managed: options.store.isManagedNode?.(found.node.id) ?? false,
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
  const cleanupById = new Map<string, { attempted: boolean; ok: boolean }>()
  for (const { node, managed } of committed.removed) {
    // eslint-disable-next-line no-await-in-loop -- Stop runtimes one at a time, as Close does.
    const cleanup = await stopRemovedNodeRuntime(node, managed, options.runtime)
    cleanupById.set(node.id, cleanup)
    if (!cleanup.ok && !warnings.includes('runtime_stop_failed')) {
      warnings.push('runtime_stop_failed')
    }
  }
  const results = committed.results.map(result =>
    result.ok
      ? {
          ...result,
          changed: true,
          runtimeCleanup: cleanupById.get(result.target) ?? { attempted: false, ok: true },
        }
      : result,
  )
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
  }
}

function describeTargets(
  state: NodeControlAppState,
  targets: string[],
  store: NodeControlAppStateStore,
): DeleteNodeTargetResult[] {
  return targets.map(target => {
    const found = findNodeForNodeControl(state.workspaces, target)
    if (!found) {
      return {
        target,
        ok: false,
        changed: false,
        error: { code: 'node.not_found', message: `Node ${JSON.stringify(target)} was not found.` },
      }
    }
    return { target, ok: true, changed: false, node: describeNode(found, store) }
  })
}

function describeNode(
  found: NonNullable<ReturnType<typeof findNodeForNodeControl>>,
  store: NodeControlAppStateStore,
): DeleteNodeTargetDto {
  const summary = toCanvasNodeSummary({
    node: found.node,
    workspace: found.workspace,
    spaceId: found.spaceId,
    observeTerminalRun: store.observeTerminalRun,
  })
  // Terminals carry their observed run; agent windows a lifecycle status; other kinds no session.
  const status = found.node.status
  const runningSession = summary.terminal
    ? summary.terminal.state === 'running'
    : !!found.node.sessionId &&
      (status === null ? !found.node.endedAt : LIVE_AGENT_STATUSES.has(status))
  return {
    id: found.node.id,
    kind: summary.kind,
    title: found.node.title,
    projectId: found.workspace.id,
    spaceId: found.spaceId,
    runningSession,
    linkedTaskId: agentTaskId(found.node),
    linkedAgentNodeId: linkedAgentNodeId(found.node),
  }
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
