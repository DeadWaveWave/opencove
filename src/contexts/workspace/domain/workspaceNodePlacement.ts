import { SPACE_NODE_PADDING } from './workspaceSpaceLayout'
import {
  containsRect,
  findCanvasOverflowPosition,
  findNearestFreeAnchorWithinBounds,
  findNearestFreePosition,
  findNearestFreePositionAroundBounds,
  findNearestFreePositionWithinBounds,
  findTouchingSlotsAroundBounds,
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
  rankPreferredAnchor,
  size,
  nodes,
  spaceRects,
  targetSpaceRect,
  preferredDirection,
  avoidRects,
  overflowDirections,
  acceptGrowth,
  compactGrowth,
}: {
  anchor: Point
  /** Explicit creation anchors, ordered by reference-edge distance; growth may beat distant interior slots. */
  preferredAnchors?: Point[]
  /**
   * Ranks a preferred anchor (lower is better; 0 is best). The first available anchor of the
   * lowest rank wins, `preferredAnchors` order breaking ties: the same choice as sorting by rank
   * first, but ranks are computed lazily, in order, for available anchors only, and the search
   * stops at the first available anchor of rank 0.
   */
  rankPreferredAnchor?: (point: Point) => number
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
   * free slot passes, without it (best effort, never a refusal; the caller reports the overlap or
   * the covered node as a warning). Slots inside the target never grow it and are not checked.
   */
  acceptGrowth?: (rect: { x: number; y: number; width: number; height: number }) => boolean
  /**
   * Automatic placement in a Space (the Worker): when the node must leave the Space, take a slot
   * touching it before stepping farther out (no empty band), and among the directions with such
   * a safe slot pick the one whose grown Space is closest to 3:2 (`overflowDirections` order
   * breaks ties). Pointer placement in the canvas does not pass it.
   */
  compactGrowth?: boolean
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

  let preferred: Point | undefined
  let preferredRank = Number.POSITIVE_INFINITY
  for (const candidate of preferredAnchors ?? []) {
    if (!isPositionAvailable(candidate, size, nodes, undefined, combinedObstaclesExceptTarget)) {
      continue
    }
    const rank = rankPreferredAnchor ? rankPreferredAnchor(candidate) : 0
    if (rank < preferredRank) {
      preferred = candidate
      preferredRank = rank
    }
    if (rank <= 0) {
      break
    }
  }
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
      if (compactGrowth && accept && overflowDirections) {
        const touching = findTouchingSlotsAroundBounds({
          desired: anchor,
          size,
          bounds: targetBounds,
          allNodes: nodes,
          directions: overflowDirections,
          gap: SPACE_NODE_PADDING,
          obstacles: combinedObstaclesExceptTarget,
          accept,
        })
        const balanced = pickBalancedSlot(touching, size, targetSpaceRect)
        if (balanced) {
          return { placement: balanced, canPlace: true }
        }
      }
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

/** Landscape target for a grown Space: 3 wide for 2 high. */
const TARGET_ASPECT = 1.5

/** The slot whose grown Space box is closest to the target aspect; earlier slots win ties. */
function pickBalancedSlot(
  slots: Array<{ position: Point }>,
  size: Size,
  space: { x: number; y: number; width: number; height: number },
): Point | null {
  let best: { position: Point; score: number } | null = null
  for (const { position } of slots) {
    const left = Math.min(space.x, position.x - SPACE_NODE_PADDING)
    const top = Math.min(space.y, position.y - SPACE_NODE_PADDING)
    const right = Math.max(space.x + space.width, position.x + size.width + SPACE_NODE_PADDING)
    const bottom = Math.max(space.y + space.height, position.y + size.height + SPACE_NODE_PADDING)
    const score = Math.abs(Math.log((right - left) / (bottom - top) / TARGET_ASPECT))
    if (!best || score < best.score - 1e-9) {
      best = { position, score }
    }
  }
  return best?.position ?? null
}
