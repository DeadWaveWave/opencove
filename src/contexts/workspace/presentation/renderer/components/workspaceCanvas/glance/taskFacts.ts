import { useMemo } from 'react'
import type {
  AgentNodeData,
  TaskPriority,
  TaskRuntimeStatus,
  TerminalNodeData,
} from '../../../types'
import { useSessionState, type SessionGlance } from './agentGlance'

/** What a card can say about a task beside its text. */
export interface TaskFacts {
  status: TaskRuntimeStatus
  priority: TaskPriority | null
  tags: readonly string[]
  /** Who works on it and what they do right now, while their window is on the canvas. */
  agent: {
    id: string
    provider: AgentNodeData['provider'] | null
    state: SessionGlance['state']
    since: number | null
  } | null
}

const NO_TAGS: readonly string[] = []

/**
 * Reads the task from its window and its agent from the live session. It subscribes to that one
 * session, and gives the same object until one of the facts changes.
 */
export function useTaskFacts(
  { task }: Pick<TerminalNodeData, 'task'>,
  /** The agent's window, as its tile knows it (FarTile.linkedAgent). */
  linkedAgent: TerminalNodeData | undefined,
): TaskFacts {
  const id = (linkedAgent && task?.linkedAgentNodeId) ?? null
  const { state, since } = useSessionState(id ?? '', linkedAgent ?? null)
  const provider = linkedAgent?.agent?.provider ?? null
  const { status = 'todo', priority = null, tags = NO_TAGS } = task ?? {}
  return useMemo(
    () => ({ status, priority, tags, agent: id ? { id, provider, state, since } : null }),
    [id, priority, provider, since, state, status, tags],
  )
}
