import { SPACE_NODE_PADDING } from './workspaceSpaceLayout'
import {
  containsRect,
  findCanvasOverflowPosition,
  findNearestFreeAnchorWithinBounds,
  findNearestFreePosition,
  findNearestFreePositionAroundBounds,
  findNearestFreePositionWithinBounds,
  inflateRect,
  isPositionAvailable,
  resolvePreferredDirections,
  toRectBounds,
  type NodePlacementDirection,
  type Point,
  type Rect,
  type Size,
  type WorkspacePlacementNode,
} from './workspaceNodePlacementGeometry'

export { inflateRect, isPositionAvailable }
export type { NodePlacementDirection, Point, Rect, Size, WorkspacePlacementNode }

export function resolveWorkspaceNodesPlacement({
  anchor,
  preferredAnchors,
  size,
  nodes,
  spaceRects,
  targetSpaceRect,
  preferredDirection,
  avoidRects,
  overflowDirections,
  acceptGrowth,
}: {
  anchor: Point
  /** Explicit creation anchors, ordered by reference-edge distance; growth may beat distant interior slots. */
  preferredAnchors?: Point[]
  size: Size
  nodes: WorkspacePlacementNode[]
  spaceRects?: Array<{ x: number; y: number; width: number; height: number }>
  targetSpaceRect?: { x: number; y: number; width: number; height: number } | null
  preferredDirection?: NodePlacementDirection
  /** Try full containment, then exhaust each direction in order; omit for pointer placement. */
  overflowDirections?: NodePlacementDirection[]
  avoidRects?: Array<{ x: number; y: number; width: number; height: number }>
  /**
   * Whether placing the node at this rectangle grows the target Space (and its ancestors)
   * safely. Slots outside the target's content area are tried with it first, then, only when no
   * free slot passes, without it (best effort; the caller reports the overlap). Slots inside the
   * target never grow it and are not checked.
   */
  acceptGrowth?: (rect: { x: number; y: number; width: number; height: number }) => boolean
}): { placement: Point; canPlace: boolean } {
  const spaceObstacles = (spaceRects ?? []).map(rect =>
    inflateRect(toRectBounds(rect), SPACE_NODE_PADDING),
  )
  const avoidObstacles = (avoidRects ?? []).map(rect => toRectBounds(rect))
  const targetObstacle = targetSpaceRect
    ? inflateRect(toRectBounds(targetSpaceRect), SPACE_NODE_PADDING)
    : null
  const obstacleEquals = (a: Rect, b: Rect): boolean =>
    a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom
  const obstaclesExceptTarget = targetObstacle
    ? spaceObstacles.filter(
        obstacle =>
          !obstacleEquals(obstacle, targetObstacle) && !containsRect(obstacle, targetObstacle),
      )
    : spaceObstacles

  const combinedSpaceObstacles = avoidObstacles.length
    ? [...spaceObstacles, ...avoidObstacles]
    : spaceObstacles
  const combinedObstaclesExceptTarget = avoidObstacles.length
    ? [...obstaclesExceptTarget, ...avoidObstacles]
    : obstaclesExceptTarget

  const preferred = preferredAnchors?.find(candidate =>
    isPositionAvailable(candidate, size, nodes, undefined, combinedObstaclesExceptTarget),
  )
  if (preferred) {
    return { placement: preferred, canPlace: true }
  }

  if (!targetSpaceRect) {
    if (isPositionAvailable(anchor, size, nodes, undefined, combinedSpaceObstacles)) {
      return { placement: anchor, canPlace: true }
    }
  }

  if (targetSpaceRect) {
    const targetBounds = toRectBounds(targetSpaceRect)
    const targetContentBounds = {
      left: targetSpaceRect.x + SPACE_NODE_PADDING,
      top: targetSpaceRect.y + SPACE_NODE_PADDING,
      right: targetSpaceRect.x + targetSpaceRect.width - SPACE_NODE_PADDING,
      bottom: targetSpaceRect.y + targetSpaceRect.height - SPACE_NODE_PADDING,
    }
    const targetAnchorBounds =
      targetContentBounds.left <= targetContentBounds.right &&
      targetContentBounds.top <= targetContentBounds.bottom
        ? targetContentBounds
        : targetBounds

    const boundedPlacement = findNearestFreePositionWithinBounds(
      anchor,
      size,
      targetContentBounds,
      nodes,
      undefined,
      combinedObstaclesExceptTarget,
    )

    if (boundedPlacement) {
      return { placement: boundedPlacement, canPlace: true }
    }

    // Growth stages: first only slots whose growth is safe, then any free slot.
    const safe = acceptGrowth ? (point: Point) => acceptGrowth({ ...point, ...size }) : undefined
    for (const accept of safe ? [safe, undefined] : [undefined]) {
      const scopedPlacement = overflowDirections
        ? null
        : findNearestFreeAnchorWithinBounds(
            anchor,
            size,
            targetAnchorBounds,
            nodes,
            undefined,
            combinedObstaclesExceptTarget,
            accept,
          )
      if (scopedPlacement) {
        return { placement: scopedPlacement, canPlace: true }
      }

      // Ownership is retained by the caller, which grows the target and its ancestors.
      // A child's current frame is a preferred region, not a hard creation boundary.
      const directionGroups = overflowDirections
        ? overflowDirections.map(direction => [direction])
        : [resolvePreferredDirections({ anchor, size, targetSpaceRect, preferredDirection })]
      for (const directions of directionGroups) {
        const aroundSpacePlacement = findNearestFreePositionAroundBounds({
          desired: anchor,
          size,
          bounds: targetBounds,
          allNodes: nodes,
          directions,
          gap: SPACE_NODE_PADDING,
          obstacles: combinedObstaclesExceptTarget,
          accept,
        })
        if (aroundSpacePlacement) {
          return { placement: aroundSpacePlacement, canPlace: true }
        }
      }
    }
    const overflow = {
      x:
        Math.max(
          targetBounds.right,
          ...nodes.map(node => node.position.x + node.data.width),
          ...combinedObstaclesExceptTarget.map(rect => rect.right),
        ) + SPACE_NODE_PADDING,
      y: anchor.y,
    }
    return {
      placement: overflow,
      canPlace: isPositionAvailable(
        overflow,
        size,
        nodes,
        undefined,
        combinedObstaclesExceptTarget,
      ),
    }
  }

  const nearbyPlacement = findNearestFreePosition(
    anchor,
    size,
    nodes,
    undefined,
    combinedSpaceObstacles,
  )
  if (isPositionAvailable(nearbyPlacement, size, nodes, undefined, combinedSpaceObstacles)) {
    return { placement: nearbyPlacement, canPlace: true }
  }

  const overflowPlacement = findCanvasOverflowPosition(
    anchor,
    size,
    nodes,
    undefined,
    combinedSpaceObstacles,
  )
  return {
    placement: overflowPlacement ?? anchor,
    canPlace:
      overflowPlacement !== null &&
      isPositionAvailable(overflowPlacement, size, nodes, undefined, combinedSpaceObstacles),
  }
}
