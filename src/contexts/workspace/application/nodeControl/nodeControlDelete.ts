import { randomUUID } from 'node:crypto'
import type { DeleteNodeInput, DeleteNodeResult } from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import {
  persistNodeControlState,
  replaceNodeControlWorkspace,
  requireNodeControlState,
  type NodeControlAppStateStore,
  type NodeControlNode,
  type NodeControlWorkspace,
} from './nodeControlState'
import {
  createTaskAgentSessionRecord,
  type TaskAgentSessionRecordTarget,
} from '../../domain/taskAgentSessionRecord'
import { findNodeForNodeControl } from './nodeDtos'
import type { NodeControlRuntimeDeps } from './nodeControlUseCases'

export async function deleteNodeForNodeControl(options: {
  store: NodeControlAppStateStore
  runtime: Pick<NodeControlRuntimeDeps, 'killSession' | 'closeWebsiteNode' | 'closePluginNode'>
  input: DeleteNodeInput
  assertActive?: () => void
  now: Date
}): Promise<DeleteNodeResult> {
  const expectedRevision = await options.store.readAppStateRevision()
  const state = requireNodeControlState(await options.store.readAppState())
  const matched = findNodeForNodeControl(state.workspaces, options.input.nodeId)
  if (!matched) {
    throw createAppError('node.not_found')
  }

  const managed = options.store.isManagedNode?.(matched.node.id) ?? false
  const nextWorkspace = removeNodeWithRelations(matched.workspace, matched.node, options.now)
  options.assertActive?.()
  const revision = await persistNodeControlState(
    options.store,
    replaceNodeControlWorkspace(state, nextWorkspace),
    expectedRevision,
  )
  const cleanup = await stopRemovedNodeRuntime(matched.node, managed, options.runtime)

  return {
    revision,
    projectId: matched.workspace.id,
    spaceId: matched.spaceId,
    nodeId: matched.node.id,
    runtimeCleanup: cleanup,
  }
}

/**
 * Stop what a removed node was running, the same way for every removal (node delete, Space
 * archive). Failures are reported, never thrown: the node is already gone from the document.
 */
export async function stopRemovedNodeRuntime(
  node: NodeControlNode,
  managed: boolean,
  runtime: Pick<NodeControlRuntimeDeps, 'killSession' | 'closeWebsiteNode' | 'closePluginNode'>,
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

export function removeNodeWithRelations(
  workspace: NodeControlWorkspace,
  target: NodeControlNode,
  now: Date,
): NodeControlWorkspace {
  const nowIso = now.toISOString()
  const nextNodes = workspace.nodes
    .filter(node => node.id !== target.id)
    .map(node => {
      if (
        target.kind === 'task' &&
        node.id === linkedAgentNodeId(target) &&
        node.kind === 'agent'
      ) {
        const agent = node.agent && typeof node.agent === 'object' ? node.agent : {}
        return { ...node, agent: { ...agent, taskId: null } }
      }

      if (target.kind === 'agent' && node.id === agentTaskId(target) && node.kind === 'task') {
        const task =
          node.task && typeof node.task === 'object' ? (node.task as Record<string, unknown>) : {}
        const sessions = Array.isArray(task.agentSessions) ? task.agentSessions : []
        // The same history entry UI Close writes, so Close means one thing wherever it starts.
        const record = createTaskAgentSessionRecord(
          { ...target, agent: target.agent as TaskAgentSessionRecordTarget['agent'] },
          nowIso,
          randomUUID,
        )
        return {
          ...node,
          task: {
            ...task,
            linkedAgentNodeId: null,
            agentSessions: record ? [record, ...sessions].slice(0, 50) : sessions,
            status: task.status === 'doing' ? 'todo' : task.status,
            updatedAt: nowIso,
          },
        }
      }

      return node
    })

  return {
    ...workspace,
    nodes: nextNodes,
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
