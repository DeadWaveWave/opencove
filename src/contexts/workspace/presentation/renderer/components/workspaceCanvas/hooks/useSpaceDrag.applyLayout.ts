import type { Node } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceSpaceRect } from '../../../types'
import type { WorkspaceDocument } from '../../../store/workspaceDocument'
import type { CanvasInteractionCommands } from '../../../store/canvasStore.interaction'
import { toLiveNodes } from '../../../utils/canvasLiveNodes'
import type { SpaceDragState } from '../types'
import { collectPushedWindowBaselines } from './useApplyNodeChanges.helpers'
import { projectWorkspaceSpaceDragLayout } from './useSpaceDrag.finalize'
import { resolveResizedSpaceRect } from './useSpaceDrag.preview'

/** The nodes with the projected positions applied; a node the projection leaves where it is stays itself. */
function applyProjectedNodePositions(
  nodes: Node<TerminalNodeData>[],
  positionById: ReadonlyMap<string, { x: number; y: number }>,
): Node<TerminalNodeData>[] {
  return nodes.map(node => {
    const nextPosition = positionById.get(node.id)
    if (
      !nextPosition ||
      (node.position.x === nextPosition.x && node.position.y === nextPosition.y)
    ) {
      return node
    }

    return { ...node, position: nextPosition }
  })
}

/**
 * One frame of a Space drag. It reads the committed document once and publishes to the
 * `interaction` slice only: the windows the drag owns (the overlay, by the rule of the node drag:
 * `toLiveNodes` against the drag-start positions and the committed ones) and the Space frames.
 * The document is written once, at the release (`finalizeWorkspaceSpaceDrag`).
 */
export function applyProjectedWorkspaceSpaceDragLayout({
  dragState,
  dx,
  dy,
  readDocument,
  heldNodeIds,
  publishLiveNodes,
  setSpaceDragFramePreview,
}: {
  dragState: SpaceDragState
  dx: number
  dy: number
  readDocument: () => WorkspaceDocument
  heldNodeIds: ReadonlySet<string>
  publishLiveNodes: CanvasInteractionCommands['publishLiveNodes']
  setSpaceDragFramePreview: CanvasInteractionCommands['setSpaceDragFramePreview']
}): void {
  const { nodes, spaces } = readDocument()
  const projected = projectWorkspaceSpaceDragLayout({
    dragState,
    dx,
    dy,
    nodes,
    spaces,
    resolveResizedRect: resolveResizedSpaceRect,
    heldNodeIds,
  })

  // A window that something else moved and this frame pushes is held from the next frame on, and
  // its baseline is the place it was pushed from (#760). The drag state is the drag's own.
  const pushedBaselines = collectPushedWindowBaselines({
    committedNodes: nodes,
    baselinePositionById: dragState.allNodePositions,
    projectedPositionById: projected.nextNodePositionById,
    isHeld: nodeId => heldNodeIds.has(nodeId),
  })
  pushedBaselines?.forEach((position, nodeId) => dragState.allNodePositions.set(nodeId, position))

  setSpaceDragFramePreview(
    new Map<string, WorkspaceSpaceRect>(
      projected.nextSpaces
        .filter(space => space.rect)
        .map(space => [space.id, space.rect!] as const),
    ),
  )
  publishLiveNodes(
    toLiveNodes(
      applyProjectedNodePositions(nodes, projected.nextNodePositionById),
      dragState.allNodePositions,
      nodes,
    ),
  )
}
