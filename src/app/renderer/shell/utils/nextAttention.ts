import type { WorkspaceState } from '@contexts/workspace/presentation/renderer'
import { buildSidebarAgentItems } from './sidebarAgents'

export interface AttentionTarget {
  workspaceId: string
  nodeId: string
}

/**
 * The next Agent that waits for you, after the window you are at and around to it again. It walks
 * every Agent of every project in the sidebar's order, not the list of those that wait: going to
 * one answers it, so that list gets shorter under a step by index. With no window to start from it
 * begins with the project you are in.
 */
export function resolveNextAttention(
  workspaces: readonly WorkspaceState[],
  needsYou: ReadonlyMap<string, number>,
  from: { workspaceId: string | null; nodeId: string | null },
): AttentionTarget | null {
  const agents = workspaces.flatMap(workspace =>
    buildSidebarAgentItems(workspace, needsYou).map(item => ({
      workspaceId: workspace.id,
      nodeId: item.node.id,
      isWaiting: item.status === 'waiting',
    })),
  )
  const current = agents.findIndex(
    agent => agent.workspaceId === from.workspaceId && agent.nodeId === from.nodeId,
  )
  const start =
    current >= 0
      ? current + 1
      : Math.max(
          0,
          agents.findIndex(agent => agent.workspaceId === from.workspaceId),
        )
  const next = [...agents.slice(start), ...agents.slice(0, start)].find(agent => agent.isWaiting)
  return next ? { workspaceId: next.workspaceId, nodeId: next.nodeId } : null
}
