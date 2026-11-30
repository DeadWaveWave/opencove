import type { Node } from '@xyflow/react'
import { clampRectInsideRect } from '@contexts/space/application/spaceContainment'
import type { TerminalNodeData, WorkspaceSpaceRect, WorkspaceSpaceState } from '../../../types'
import type { SpaceDragState } from '../types'
import type { CanvasInteractionCommands } from '../../../store/canvasStore.interaction'
import type { UpdateCanvasDocument } from './useNodesStore.types'
import { type LayoutDirection } from '../../../utils/spaceLayout'
import { projectWorkspacePushAwayLayout } from '../../../utils/workspacePushAwayProjection'
import { projectChildSpaceWithinParent } from './useSpaceDrag.childProjection'
import { projectSpaceDragWithCollapse, type SpaceDragLayoutInput } from './useSpaceDrag.collapse'
import { containChildSpaceResizeLayout } from './useSpaceDrag.containment'

type ResolveResizedRect = (dragState: SpaceDragState, dx: number, dy: number) => WorkspaceSpaceRect

const CHILD_SPACE_DRAG_PADDING = 12

export interface ProjectedSpaceDragLayout {
  nextSpaces: WorkspaceSpaceState[]
  nextNodePositionById: Map<string, { x: number; y: number }>
}

export function projectWorkspaceSpaceDragLayout(
  input: SpaceDragLayoutInput,
): ProjectedSpaceDragLayout {
  return projectSpaceDragWithCollapse(withCommittedBaseline(input), projectSpaceDragLayout)
}

/**
 * The drag's baseline of a window it does not hold is where `nodes` has it now: a window that
 * something else moved during the drag is pushed from its new place (#760). The windows of the
 * overlay keep the drag-start place; the ones the Space carries are planned from their own
 * `initialNodePositions` anyway. One map per frame, O(n).
 */
function withCommittedBaseline(input: SpaceDragLayoutInput): SpaceDragLayoutInput {
  const { heldNodeIds, dragState, nodes } = input
  if (!heldNodeIds) {
    return input
  }

  const allNodePositions = new Map(dragState.allNodePositions)
  for (const node of nodes) {
    if (allNodePositions.has(node.id) && !heldNodeIds.has(node.id)) {
      allNodePositions.set(node.id, { x: node.position.x, y: node.position.y })
    }
  }

  return { ...input, dragState: { ...dragState, allNodePositions } }
}

function projectSpaceDragLayout({
  dragState,
  dx,
  dy,
  nodes,
  spaces,
  resolveResizedRect,
}: SpaceDragLayoutInput): ProjectedSpaceDragLayout {
  const baselineNodes = restoreBaselineNodes(nodes, dragState.allNodePositions)
  const handle = dragState.handle
  const targetSpace = spaces.find(space => space.id === dragState.spaceId) ?? null
  const movedSpaceIds = new Set([
    dragState.spaceId,
    ...collectDescendantSpaceIds(spaces, dragState.spaceId),
  ])
  const owningSpaceIdByNodeId = buildOwningSpaceIdByNodeId(spaces)

  if (handle.kind === 'move') {
    const desiredRect: WorkspaceSpaceRect = {
      ...dragState.initialRect,
      x: dragState.initialRect.x + dx,
      y: dragState.initialRect.y + dy,
    }
    const nextRect = resolveContainedSpaceRect({
      desiredRect,
      space: targetSpace,
      spaces,
    })
    const effectiveDx = nextRect.x - dragState.initialRect.x
    const effectiveDy = nextRect.y - dragState.initialRect.y

    if (effectiveDx === 0 && effectiveDy === 0) {
      return {
        nextSpaces: spaces,
        nextNodePositionById: new Map(
          baselineNodes.map(node => [node.id, { x: node.position.x, y: node.position.y }]),
        ),
      }
    }

    const draftSpaces = spaces.map(space =>
      movedSpaceIds.has(space.id) && space.rect
        ? {
            ...space,
            rect: {
              ...space.rect,
              x: space.rect.x + effectiveDx,
              y: space.rect.y + effectiveDy,
            },
          }
        : space,
    )

    const draftNodes = baselineNodes.map(node => {
      const initial = dragState.initialNodePositions.get(node.id)
      const ownerSpaceId = owningSpaceIdByNodeId.get(node.id) ?? null
      if (!initial && (!ownerSpaceId || !movedSpaceIds.has(ownerSpaceId))) {
        return node
      }

      const baseline = initial ?? node.position
      return {
        ...node,
        position: {
          x: baseline.x + effectiveDx,
          y: baseline.y + effectiveDy,
        },
      }
    })

    if (targetSpace?.parentSpaceId) {
      const projected = projectChildSpaceWithinParent({
        targetSpaceId: dragState.spaceId,
        parentSpaceId: targetSpace.parentSpaceId,
        draftSpaces,
        previousSpaces: spaces,
        draftNodes,
        movedSpaceIds,
        owningSpaceIdByNodeId,
        draggedNodeIds: new Set(dragState.initialNodePositions.keys()),
        directions: resolveMoveDirections(effectiveDx, effectiveDy),
        childSpaceDragPadding: CHILD_SPACE_DRAG_PADDING,
      })

      return propagateMovedParentDeltas({
        projected,
        previousSpaces: spaces,
        baselineNodes,
      })
    }

    const projected = projectWorkspacePushAwayLayout({
      spaces: draftSpaces,
      nodes: draftNodes,
      pinnedGroupIds: [...movedSpaceIds],
      sourceGroupIds: [dragState.spaceId],
      directions: resolveMoveDirections(effectiveDx, effectiveDy),
      gap: 0,
    })

    return propagateMovedParentDeltas({
      projected,
      previousSpaces: spaces,
      baselineNodes,
    })
  }

  const nextRect = resolveContainedSpaceRect({
    desiredRect: resolveResizedRect(dragState, dx, dy),
    space: targetSpace,
    spaces,
  })
  if (rectEquals(nextRect, dragState.initialRect)) {
    return {
      nextSpaces: spaces,
      nextNodePositionById: new Map(baselineNodes.map(node => [node.id, node.position])),
    }
  }

  const draftSpaces = spaces.map(space =>
    space.id === dragState.spaceId
      ? {
          ...space,
          rect: nextRect,
        }
      : space,
  )

  if (targetSpace?.parentSpaceId) {
    const projected = projectChildSpaceWithinParent({
      targetSpaceId: dragState.spaceId,
      parentSpaceId: targetSpace.parentSpaceId,
      draftSpaces,
      previousSpaces: spaces,
      draftNodes: baselineNodes,
      movedSpaceIds,
      owningSpaceIdByNodeId,
      draggedNodeIds: new Set(),
      directions: resolveResizeDirections(dragState.initialRect, nextRect),
      childSpaceDragPadding: CHILD_SPACE_DRAG_PADDING,
      allowParentExpansion: true,
    })
    return containChildSpaceResizeLayout(
      propagateMovedParentDeltas({
        projected,
        previousSpaces: spaces,
        baselineNodes,
        excludeParentIds: new Set([dragState.spaceId]),
      }),
      targetSpace.parentSpaceId,
      baselineNodes,
    )
  }

  const pinnedResizeGroupIds = [
    dragState.spaceId,
    ...collectDescendantSpaceIds(spaces, dragState.spaceId),
  ]
  const projected = projectWorkspacePushAwayLayout({
    spaces: draftSpaces,
    nodes: baselineNodes,
    pinnedGroupIds: pinnedResizeGroupIds,
    sourceGroupIds: [dragState.spaceId],
    directions: resolveResizeDirections(dragState.initialRect, nextRect),
    gap: 0,
  })

  return propagateMovedParentDeltas({
    projected,
    previousSpaces: spaces,
    baselineNodes,
    excludeParentIds: new Set([dragState.spaceId]),
  })
}

export function finalizeWorkspaceSpaceDrag({
  dragState,
  dx,
  dy,
  heldNodeIds,
  resolveResizedRect,
  updateCanvasDocument,
  endLiveNodes,
  setSpaceDragFramePreview,
}: {
  dragState: SpaceDragState
  dx: number
  dy: number
  heldNodeIds: ReadonlySet<string>
  resolveResizedRect: ResolveResizedRect
  updateCanvasDocument: UpdateCanvasDocument
  endLiveNodes: CanvasInteractionCommands['endLiveNodes']
  setSpaceDragFramePreview: CanvasInteractionCommands['setSpaceDragFramePreview']
}): void {
  // The layout is planned inside the recipe, from the document the write is computed from, and
  // the node positions and the Spaces are one store update. The flush rides on it. This is the one
  // write of a Space drag: its frames only published to the overlay.
  updateCanvasDocument(
    ({ nodes: prevNodes, spaces: prevSpaces }) => {
      const projected = projectWorkspaceSpaceDragLayout({
        dragState,
        dx,
        dy,
        nodes: prevNodes,
        spaces: prevSpaces,
        resolveResizedRect,
        heldNodeIds,
      })
      let hasChanged = false
      const nextNodes = prevNodes.map(node => {
        const nextPosition = projected.nextNodePositionById.get(node.id)
        if (!nextPosition) {
          return node
        }

        // A window the drag did not move is planned at its drag-start place: it keeps the store's
        // position, so a move of it from elsewhere during the drag stands, as the overlay showed it.
        const start = dragState.allNodePositions.get(node.id)
        if (start && start.x === nextPosition.x && start.y === nextPosition.y) {
          return node
        }

        if (node.position.x === nextPosition.x && node.position.y === nextPosition.y) {
          return node
        }

        hasChanged = true
        return {
          ...node,
          position: nextPosition,
        }
      })

      return { nodes: hasChanged ? nextNodes : prevNodes, spaces: projected.nextSpaces }
    },
    { syncLayout: false, flush: true },
  )
  // The document first, the overlay and the preview after it, in this one block: a render between
  // the two would show the overlay over the released nodes, never the nodes before the drag.
  endLiveNodes()
  setSpaceDragFramePreview(null)
}

function restoreBaselineNodes(
  nodes: Node<TerminalNodeData>[],
  allNodePositions: Map<string, { x: number; y: number }>,
): Node<TerminalNodeData>[] {
  return nodes.map(node => {
    const baseline = allNodePositions.get(node.id)
    if (!baseline) {
      return node
    }

    if (node.position.x === baseline.x && node.position.y === baseline.y) {
      return node
    }

    return {
      ...node,
      position: baseline,
    }
  })
}

function rectEquals(a: WorkspaceSpaceRect, b: WorkspaceSpaceRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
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
      const parentSpaceId = space.parentSpaceId ?? null
      if (!parentSpaceId || descendants.has(space.id)) {
        continue
      }

      if (parentSpaceId === rootSpaceId || descendants.has(parentSpaceId)) {
        descendants.add(space.id)
        changed = true
      }
    }
  }

  return descendants
}

function buildOwningSpaceIdByNodeId(spaces: WorkspaceSpaceState[]): Map<string, string> {
  const owningSpaceIdByNodeId = new Map<string, string>()

  for (const space of spaces) {
    for (const nodeId of space.nodeIds) {
      owningSpaceIdByNodeId.set(nodeId, space.id)
    }
  }

  return owningSpaceIdByNodeId
}

function resolveContainedSpaceRect({
  desiredRect,
  space,
  spaces,
}: {
  desiredRect: WorkspaceSpaceRect
  space: WorkspaceSpaceState | null
  spaces: WorkspaceSpaceState[]
}): WorkspaceSpaceRect {
  const parentSpaceId = space?.parentSpaceId ?? null
  if (!parentSpaceId) {
    return desiredRect
  }

  const parentRect = spaces.find(candidate => candidate.id === parentSpaceId)?.rect ?? null
  return parentRect
    ? clampRectInsideRect(desiredRect, parentRect, CHILD_SPACE_DRAG_PADDING)
    : desiredRect
}

function propagateMovedParentDeltas({
  projected,
  previousSpaces,
  baselineNodes,
  excludeParentIds = new Set(),
}: {
  projected: ProjectedSpaceDragLayout
  previousSpaces: WorkspaceSpaceState[]
  baselineNodes: Node<TerminalNodeData>[]
  excludeParentIds?: Set<string>
}): ProjectedSpaceDragLayout {
  const nextSpaceById = new Map(projected.nextSpaces.map(space => [space.id, space] as const))
  const previousSpaceById = new Map(previousSpaces.map(space => [space.id, space] as const))
  const baselineNodeById = new Map(baselineNodes.map(node => [node.id, node] as const))
  const nextNodePositionById = new Map(projected.nextNodePositionById)
  let nextSpaces = projected.nextSpaces

  for (const previousParent of previousSpaces) {
    if (excludeParentIds.has(previousParent.id) || !previousParent.rect) {
      continue
    }

    const nextParent = nextSpaceById.get(previousParent.id) ?? null
    if (!nextParent?.rect) {
      continue
    }

    const dx = nextParent.rect.x - previousParent.rect.x
    const dy = nextParent.rect.y - previousParent.rect.y
    if (dx === 0 && dy === 0) {
      continue
    }

    const descendantSpaceIds = collectDescendantSpaceIds(previousSpaces, previousParent.id)
    for (const descendantSpaceId of descendantSpaceIds) {
      const previousDescendant = previousSpaceById.get(descendantSpaceId) ?? null
      const nextDescendant = nextSpaceById.get(descendantSpaceId) ?? null
      if (!previousDescendant?.rect || !nextDescendant?.rect) {
        continue
      }

      const movedRect = {
        ...previousDescendant.rect,
        x: previousDescendant.rect.x + dx,
        y: previousDescendant.rect.y + dy,
      }
      nextSpaceById.set(descendantSpaceId, { ...nextDescendant, rect: movedRect })
      nextSpaces = nextSpaces.map(space =>
        space.id === descendantSpaceId ? { ...space, rect: movedRect } : space,
      )

      for (const nodeId of previousDescendant.nodeIds) {
        const baselineNode = baselineNodeById.get(nodeId) ?? null
        if (!baselineNode) {
          continue
        }

        nextNodePositionById.set(nodeId, {
          x: baselineNode.position.x + dx,
          y: baselineNode.position.y + dy,
        })
      }
    }
  }

  return {
    nextSpaces,
    nextNodePositionById,
  }
}

function resolveMoveDirections(dx: number, dy: number): LayoutDirection[] {
  const ordered: LayoutDirection[] = []
  const xDirection = dx >= 0 ? ('x+' as const) : ('x-' as const)
  const yDirection = dy >= 0 ? ('y+' as const) : ('y-' as const)

  if (Math.abs(dx) >= Math.abs(dy)) {
    ordered.push(xDirection, yDirection)
  } else {
    ordered.push(yDirection, xDirection)
  }

  if (!ordered.includes('y+')) {
    ordered.push('y+')
  }
  if (!ordered.includes('y-')) {
    ordered.push('y-')
  }
  if (!ordered.includes('x+')) {
    ordered.push('x+')
  }
  if (!ordered.includes('x-')) {
    ordered.push('x-')
  }

  return ordered
}

function resolveResizeDirections(
  initialRect: WorkspaceSpaceRect,
  nextRect: WorkspaceSpaceRect,
): LayoutDirection[] {
  const ordered: LayoutDirection[] = []

  if (nextRect.x < initialRect.x) {
    ordered.push('x-')
  }
  if (nextRect.x + nextRect.width > initialRect.x + initialRect.width) {
    ordered.push('x+')
  }
  if (nextRect.y < initialRect.y) {
    ordered.push('y-')
  }
  if (nextRect.y + nextRect.height > initialRect.y + initialRect.height) {
    ordered.push('y+')
  }

  if (!ordered.includes('y+')) {
    ordered.push('y+')
  }
  if (!ordered.includes('y-')) {
    ordered.push('y-')
  }
  if (!ordered.includes('x+')) {
    ordered.push('x+')
  }
  if (!ordered.includes('x-')) {
    ordered.push('x-')
  }

  return ordered
}
