import type { Node } from '@xyflow/react'
import { nodeKindHasWorkerScrollback } from '@shared/contracts/nodeKindDescriptors'
import type { TerminalNodeData } from '../../../types'
import { publishTerminalScrollback } from '../../../utils/persistence/terminalScrollbackPublication'

export function persistNodeScrollback(
  node: Node<TerminalNodeData>,
  scrollback: string | null,
): void {
  if (nodeKindHasWorkerScrollback(node.data.kind)) {
    publishTerminalScrollback({ nodeId: node.id, sessionId: node.data.sessionId, scrollback })
  }
}
