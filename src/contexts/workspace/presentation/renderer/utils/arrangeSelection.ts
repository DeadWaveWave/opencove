import type { Node } from '@xyflow/react'
import { createArrangeSpaceTree } from '@contexts/workspace/domain/workspaceArrange/workspaceArrange.nesting'
import { findNearestFreePosition } from '@contexts/workspace/domain/workspaceNodePlacementGeometry'
import type { TerminalNodeData, WorkspaceSpaceState } from '../types'
import { collectSpaceDescendantIds } from './canvasCollapse'
import {
  arrangeWorkspaceCanvas,
  arrangeWorkspaceInSpace,
  WORKSPACE_ARRANGE_GAP_PX,
  type WorkspaceArrangeResult,
} from './workspaceArrange'

type CanvasNode = Node<TerminalNodeData>
type Result = WorkspaceArrangeResult<CanvasNode, WorkspaceSpaceState>
type CanvasArrangeInput = Parameters<
  typeof arrangeWorkspaceCanvas<CanvasNode, WorkspaceSpaceState>
>[0]

function boundsOf(nodes: readonly CanvasNode[]) {
  const x = Math.min(...nodes.map(node => node.position.x))
  const y = Math.min(...nodes.map(node => node.position.y))
  return {
    x,
    y,
    width: Math.max(...nodes.map(node => node.position.x + node.data.width)) - x,
    height: Math.max(...nodes.map(node => node.position.y + node.data.height)) - y,
  }
}

/**
 * Arranges chosen windows. Those on the canvas itself are packed together, as near to where they
 * were as the windows and Spaces around them allow; nothing else moves. A window in a Space keeps
 * its place in it, so its Space is arranged instead. A chosen Space is arranged with all its child
 * Spaces.
 */
export function arrangeSelectedWindows({
  nodeIds,
  spaceIds = [],
  nodes,
  spaces,
  cardNodeIds,
  ...options
}: CanvasArrangeInput & {
  nodeIds: readonly string[]
  spaceIds?: readonly string[]
}): Result {
  const chosen = new Set(nodeIds)
  const chosenSpaces = new Set(spaceIds.flatMap(id => [...collectSpaceDescendantIds(id, spaces)]))
  let result: Result = { nodes, spaces, warnings: [], didChange: false }

  // Children before parents, so that a parent makes room for its child Spaces at their final size.
  const { depthById } = createArrangeSpaceTree(spaces)
  const depthOf = (space: WorkspaceSpaceState): number => depthById.get(space.id) ?? 0
  for (const space of [...spaces].sort((left, right) => depthOf(right) - depthOf(left))) {
    if (chosenSpaces.has(space.id) || space.nodeIds.some(id => chosen.has(id))) {
      const next = arrangeWorkspaceInSpace({
        ...options,
        spaceId: space.id,
        nodes: result.nodes,
        spaces: result.spaces,
        cardNodeIds,
      })
      result = {
        ...next,
        warnings: [...result.warnings, ...next.warnings],
        didChange: result.didChange || next.didChange,
      }
    }
  }

  const owned = new Set(spaces.flatMap(space => space.nodeIds))
  const loose = result.nodes.filter(node => chosen.has(node.id) && !owned.has(node.id))
  if (loose.length === 0) {
    return result
  }
  const packed = arrangeWorkspaceCanvas<CanvasNode, WorkspaceSpaceState>({
    ...options,
    nodes: loose,
    spaces: [],
    cardNodeIds,
  }).nodes

  const packedBounds = boundsOf(packed)
  const gap = Math.round(WORKSPACE_ARRANGE_GAP_PX / 2)
  const place = findNearestFreePosition(
    { x: packedBounds.x - gap, y: packedBounds.y - gap },
    { width: packedBounds.width + 2 * gap, height: packedBounds.height + 2 * gap },
    result.nodes.filter(node => !chosen.has(node.id) && !owned.has(node.id)),
    undefined,
    result.spaces.flatMap(({ rect }) =>
      rect
        ? [{ left: rect.x, top: rect.y, right: rect.x + rect.width, bottom: rect.y + rect.height }]
        : [],
    ),
  )
  const dx = place.x + gap - packedBounds.x
  const dy = place.y + gap - packedBounds.y
  const placedById = new Map(
    packed.map(node => [
      node.id,
      { ...node, position: { x: node.position.x + dx, y: node.position.y + dy } },
    ]),
  )
  let moved = false
  const nextNodes = result.nodes.map(node => {
    const placed = placedById.get(node.id)
    if (
      !placed ||
      (placed.position.x === node.position.x && placed.position.y === node.position.y)
    ) {
      return node
    }
    moved = true
    return placed
  })
  return moved ? { ...result, nodes: nextNodes, didChange: true } : result
}
