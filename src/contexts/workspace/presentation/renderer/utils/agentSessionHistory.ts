import type { Node } from '@xyflow/react'
import type { TaskAgentSessionRecord, TerminalNodeData } from '../types'
import { createTaskAgentSessionRecord as createRecord } from '../../../domain/taskAgentSessionRecord'

/** The renderer's Close and the Worker's node.delete share one rule, in the workspace domain. */
export function createTaskAgentSessionRecord(
  target: Node<TerminalNodeData> | undefined,
  now: string,
): TaskAgentSessionRecord | null {
  return target
    ? (createRecord(target.data, now, () => crypto.randomUUID()) as TaskAgentSessionRecord | null)
    : null
}

export function appendTaskAgentSessionRecordToHistory({
  prevNodes,
  taskNodeId,
  agentSessionRecord,
  now,
}: {
  prevNodes: Node<TerminalNodeData>[]
  taskNodeId: string
  agentSessionRecord: TaskAgentSessionRecord
  now: string
}): Node<TerminalNodeData>[] {
  let didChange = false
  const nextNodes = prevNodes.map(node => {
    if (node.id !== taskNodeId || node.data.kind !== 'task' || !node.data.task) {
      return node
    }

    const existingSessions = Array.isArray(node.data.task.agentSessions)
      ? node.data.task.agentSessions
      : []

    didChange = true
    return {
      ...node,
      data: {
        ...node.data,
        task: {
          ...node.data.task,
          agentSessions: [agentSessionRecord, ...existingSessions].slice(0, 50),
          updatedAt: now,
        },
      },
    }
  })

  return didChange ? nextNodes : prevNodes
}
