import type { PersistedTaskAgentSessionRecord } from '../../../shared/contracts/persistedAppState'
import { taskStatusAfterAgentRemoval } from '../../../shared/contracts/taskAgentRelease'

/** How many agent sessions a task keeps in its history; the newest come first. */
export const TASK_AGENT_SESSION_HISTORY_LIMIT = 50

type Fields = Record<string, unknown>

/**
 * How the planner reads and writes one node, so the renderer's React Flow nodes (fields under
 * `data`) and the Worker's persisted nodes (fields at the top level) share one removal rule.
 */
export interface NodeRemovalShape<N> {
  id(node: N): string
  kind(node: N): string
  agent(node: N): Fields | null
  task(node: N): Fields | null
  withAgent(node: N, agent: Fields): N
  withTask(node: N, task: Fields): N
}

function stringField(record: Fields | null, key: string): string | null {
  const value = record?.[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * Remove a node and release its relations, the one rule behind Close in the app and the Worker's
 * node.delete: a removed task unlinks its agent; a removed agent releases its task (link cleared,
 * `doing` back to `todo`) and prepends its session record to the task's history.
 */
export function planNodeRemoval<N>(
  nodes: readonly N[],
  target: N,
  shape: NodeRemovalShape<N>,
  options: { now: string; sessionRecord: PersistedTaskAgentSessionRecord | null },
): N[] {
  const targetId = shape.id(target)
  const targetKind = shape.kind(target)
  const linkedAgentId =
    targetKind === 'task' ? stringField(shape.task(target), 'linkedAgentNodeId') : null
  const linkedTaskId = targetKind === 'agent' ? stringField(shape.agent(target), 'taskId') : null

  return nodes
    .filter(node => shape.id(node) !== targetId)
    .map(node => {
      const agent = shape.agent(node)
      if (
        linkedAgentId &&
        shape.id(node) === linkedAgentId &&
        shape.kind(node) === 'agent' &&
        agent
      ) {
        return shape.withAgent(node, { ...agent, taskId: null })
      }
      const task = shape.task(node)
      if (linkedTaskId && shape.id(node) === linkedTaskId && shape.kind(node) === 'task' && task) {
        const sessions = Array.isArray(task.agentSessions) ? task.agentSessions : []
        return shape.withTask(node, {
          ...task,
          linkedAgentNodeId: null,
          agentSessions: options.sessionRecord
            ? [options.sessionRecord, ...sessions].slice(0, TASK_AGENT_SESSION_HISTORY_LIMIT)
            : sessions,
          status: taskStatusAfterAgentRemoval(task.status),
          updatedAt: options.now,
        })
      }
      return node
    })
}
