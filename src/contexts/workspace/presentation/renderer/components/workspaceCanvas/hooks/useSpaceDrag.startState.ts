import type { Node } from '@xyflow/react'
import type { Point, TerminalNodeData, WorkspaceSpaceState } from '../../../types'
import type { SpaceDragState } from '../types'
import type { SpaceFrameHandle } from '../../../utils/spaceLayout'

interface CreateSpaceDragStateParams {
  pointerId: number
  spaceId: string
  startFlow: Point
  startClient: Point
  togglesSelection: boolean
  targetSpace: WorkspaceSpaceState
  handle: SpaceFrameHandle
  nodes: Node<TerminalNodeData>[]
  spaces: WorkspaceSpaceState[]
  selectedNodeIds: readonly string[]
}

export function createSpaceDragState({
  pointerId,
  spaceId,
  startFlow,
  startClient,
  togglesSelection,
  targetSpace,
  handle,
  nodes,
  spaces,
  selectedNodeIds,
}: CreateSpaceDragStateParams): SpaceDragState {
  const movableNodes =
    handle.kind !== 'move'
      ? []
      : [...new Set<string>([...targetSpace.nodeIds, ...selectedNodeIds])]
          .map(nodeId => nodes.find(node => node.id === nodeId))
          .filter((node): node is Node<TerminalNodeData> => Boolean(node))

  const ownedBounds =
    handle.kind !== 'resize'
      ? null
      : resolveSpaceOwnedBounds({
          nodeIds: targetSpace.nodeIds,
          nodes,
          spaces,
          spaceId: targetSpace.id,
        })

  return {
    pointerId,
    spaceId,
    startFlow,
    startClient,
    togglesSelection,
    initialRect: targetSpace.rect!,
    allNodePositions: new Map(
      nodes.map(node => [node.id, { x: node.position.x, y: node.position.y }]),
    ),
    initialNodePositions: new Map(
      movableNodes.map(node => [node.id, { x: node.position.x, y: node.position.y }]),
    ),
    ownedBounds,
    handle,
  }
}

export function resolveSpaceOwnedBounds({
  nodeIds,
  nodes,
  spaces,
  spaceId,
}: {
  nodeIds: string[]
  nodes: Node<TerminalNodeData>[]
  spaces: WorkspaceSpaceState[]
  spaceId: string
}): SpaceDragState['ownedBounds'] {
  const descendantSpaceIds = collectDescendantSpaceIds(spaces, spaceId)
  const descendantRects = spaces
    .filter(space => descendantSpaceIds.has(space.id) && space.rect)
    .map(space => space.rect!)
  const ownedNodes = nodeIds
    .concat(
      spaces.filter(space => descendantSpaceIds.has(space.id)).flatMap(space => space.nodeIds),
    )
    .map(nodeId => nodes.find(node => node.id === nodeId))
    .filter((node): node is Node<TerminalNodeData> => Boolean(node))

  if (ownedNodes.length === 0 && descendantRects.length === 0) {
    return null
  }

  let left = Number.POSITIVE_INFINITY
  let top = Number.POSITIVE_INFINITY
  let right = Number.NEGATIVE_INFINITY
  let bottom = Number.NEGATIVE_INFINITY

  for (const node of ownedNodes) {
    left = Math.min(left, node.position.x)
    top = Math.min(top, node.position.y)
    right = Math.max(right, node.position.x + node.data.width)
    bottom = Math.max(bottom, node.position.y + node.data.height)
  }

  for (const rect of descendantRects) {
    left = Math.min(left, rect.x)
    top = Math.min(top, rect.y)
    right = Math.max(right, rect.x + rect.width)
    bottom = Math.max(bottom, rect.y + rect.height)
  }

  if (
    !Number.isFinite(left) ||
    !Number.isFinite(top) ||
    !Number.isFinite(right) ||
    !Number.isFinite(bottom)
  ) {
    return null
  }

  return { left, top, right, bottom }
}

function collectDescendantSpaceIds(
  spaces: WorkspaceSpaceState[],
  rootSpaceId: string,
): Set<string> {
  const descendants = new Set<string>()
  let changed = true

  while (changed) {
    changed = false
    for (const space of spaces) {
      const parentId = space.parentSpaceId ?? null
      if (!parentId || descendants.has(space.id)) {
        continue
      }

      if (parentId === rootSpaceId || descendants.has(parentId)) {
        descendants.add(space.id)
        changed = true
      }
    }
  }

  return descendants
}
