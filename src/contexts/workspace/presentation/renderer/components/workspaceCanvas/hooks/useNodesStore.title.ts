import type { Node } from '@xyflow/react'
import type { TerminalNodeData } from '../../../types'
import { buildAgentNodeTitle, resolveClearedAgentTitle } from '../../../utils/agentTitle'

export function shouldRenameWorkspaceNode(node: Node<TerminalNodeData>, nodeId: string): boolean {
  return (
    node.id === nodeId &&
    (node.data.kind === 'terminal' || (node.data.kind === 'agent' && node.data.agent !== null))
  )
}

/**
 * The title and pin a rename leaves. A named window is pinned: the provider session's title no
 * longer replaces it. Clearing an agent window's name unpins it instead, so its title follows the
 * session (or its task) again; clearing never freezes it at the bare provider name.
 */
export function resolveRenamedWorkspaceNodeTitle(
  node: Node<TerminalNodeData>,
  normalizedTitle: string,
): { title: string; pinned: boolean } {
  // Only agent windows carry agent data (see shouldRenameWorkspaceNode).
  const { agent } = node.data
  if (normalizedTitle.length === 0) {
    if (agent) {
      return {
        title:
          agent.taskId !== null
            ? node.data.title
            : (resolveClearedAgentTitle(node.data) ?? node.data.title),
        pinned: false,
      }
    }

    return { title: '', pinned: true }
  }

  if (node.data.titleIsLiteral === true || !agent) {
    return { title: normalizedTitle, pinned: true }
  }

  const agentTitlePrefix = `${buildAgentNodeTitle(agent.provider, '')} · `
  return {
    title: normalizedTitle.startsWith(agentTitlePrefix)
      ? normalizedTitle
      : buildAgentNodeTitle(agent.provider, normalizedTitle),
    pinned: true,
  }
}
