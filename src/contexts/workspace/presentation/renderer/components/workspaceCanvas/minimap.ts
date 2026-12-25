import type { Node } from '@xyflow/react'
import type { TerminalNodeData } from '../../types'
import { resolveAgentPresentation } from '../../utils/agentPresentation'

/** The map shows where work happens: colour is an agent's state, every other window is neutral. */
export function resolveWorkspaceMinimapNodeColor(node: Node<TerminalNodeData>): string {
  switch (resolveAgentPresentation(node.data).status) {
    case 'running':
    case 'restoring':
      return 'var(--cove-canvas-map-working)'
    case 'waiting':
      return 'var(--cove-canvas-map-waiting)'
    case 'failed':
      return 'var(--cove-canvas-map-failed)'
    default:
      return 'var(--cove-canvas-map-window)'
  }
}
