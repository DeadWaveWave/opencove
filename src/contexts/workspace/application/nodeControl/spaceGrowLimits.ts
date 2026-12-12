import type {
  SpaceGrowLimit,
  SpaceGrowObstacle,
  SpaceGrowSide,
  SpaceGrowSides,
  SpaceUpdateFrame,
} from '../../../../shared/contracts/dto/spaceUpdate'
import { collectAncestorSpaces, growSpaceAncestors, rectsOverlap } from '../../../space/application'
import { SPACE_NODE_PADDING } from '../../domain/workspaceSpaceLayout'
import type { NodeControlWorkspace } from './nodeControlState'
import { nodeNearSpaceRects } from './nodeNearSpaceRects'
import { SPACE_NEAR_GAP } from './spaceCreateNear'

export const GROW_LIMITED_WARNING = 'grow_limited'
/**
 * The gap a grown side keeps from what lies ahead of it: the gaps automatic placement leaves, so
 * a grow never comes closer than placement would have put things. A sibling Space: the gap of
 * `space create|move --near`. A loose node: the padding placement keeps around nodes.
 */
const GROW_GAP: Record<Obstacle['kind'], number> = {
  space: SPACE_NEAR_GAP,
  node: SPACE_NODE_PADDING,
}
const SIDES: SpaceGrowSide[] = ['left', 'right', 'top', 'bottom']
/** The margin an ancestor Space keeps around a child Space when it grows to contain it. */
export const CHILD_PADDING = 12

interface Obstacle {
  kind: 'space' | 'node'
  id: string
  name: string
  rect: SpaceUpdateFrame
}

export interface SpaceGrowPlan {
  frame: SpaceUpdateFrame
  grown: SpaceGrowSides
  /** Each side that got less than asked, in side order. */
  limitedBy: SpaceGrowLimit[]
}

/**
 * What a growing Space must stay clear of: its sibling Spaces (unless the caller accepts an
 * overlap) and the loose nodes at its level (root canvas or directly in an ancestor), which it
 * must never cover because coordinates never change membership.
 */
function growObstacles(
  workspace: NodeControlWorkspace,
  spaceId: string,
  allowOverlap: boolean,
): Obstacle[] {
  const target = workspace.spaces.find(space => space.id === spaceId)!
  const shown = nodeNearSpaceRects(workspace)
  const parentId = target.parentSpaceId ?? null
  const obstacles: Obstacle[] = []
  if (!allowOverlap) {
    for (const space of workspace.spaces) {
      const rect = shown.get(space.id)
      if (space.id !== spaceId && (space.parentSpaceId ?? null) === parentId && rect) {
        obstacles.push({ kind: 'space', id: space.id, name: space.name || space.id, rect })
      }
    }
  }
  const levels = new Set<string | null>([
    null,
    ...collectAncestorSpaces(workspace.spaces, spaceId).map(space => space.id),
  ])
  for (const node of workspace.nodes) {
    const container = workspace.spaces.find(space => space.nodeIds.includes(node.id))?.id ?? null
    if (levels.has(container)) {
      obstacles.push({
        kind: 'node',
        id: node.id,
        name: node.title || node.id,
        rect: { ...node.position, width: node.width, height: node.height },
      })
    }
  }
  return obstacles
}

interface AncestorObstacles {
  id: string
  name: string
  rect: SpaceUpdateFrame
  obstacles: Obstacle[]
}

/**
 * A nested Space's growth grows its ancestors (each keeps CHILD_PADDING around its child), so
 * each ancestor must stay clear of what lies at its own level: its sibling Spaces (unless the
 * caller accepts an overlap) and the loose nodes above it.
 */
function ancestorObstacles(
  workspace: NodeControlWorkspace,
  spaceId: string,
  allowOverlap: boolean,
): AncestorObstacles[] {
  const shown = nodeNearSpaceRects(workspace)
  const ancestors = collectAncestorSpaces(workspace.spaces, spaceId)
  return ancestors.flatMap((ancestor, index) => {
    if (!ancestor.rect) {
      return []
    }
    const parentId = ancestor.parentSpaceId ?? null
    const obstacles: Obstacle[] = []
    if (!allowOverlap) {
      for (const space of workspace.spaces) {
        const rect = shown.get(space.id)
        if (space.id !== ancestor.id && (space.parentSpaceId ?? null) === parentId && rect) {
          obstacles.push({ kind: 'space', id: space.id, name: space.name || space.id, rect })
        }
      }
    }
    const levels = new Set<string | null>([null, ...ancestors.slice(index + 1).map(a => a.id)])
    for (const node of workspace.nodes) {
      const container = workspace.spaces.find(space => space.nodeIds.includes(node.id))?.id ?? null
      if (levels.has(container)) {
        obstacles.push({
          kind: 'node',
          id: node.id,
          name: node.title || node.id,
          rect: { ...node.position, width: node.width, height: node.height },
        })
      }
    }
    return [{ id: ancestor.id, name: ancestor.name || ancestor.id, rect: ancestor.rect, obstacles }]
  })
}

const growSide = (rect: SpaceUpdateFrame, side: SpaceGrowSide, room: number): SpaceUpdateFrame =>
  side === 'left'
    ? { ...rect, x: rect.x - room, width: rect.width + room }
    : side === 'right'
      ? { ...rect, width: rect.width + room }
      : side === 'top'
        ? { ...rect, y: rect.y - room, height: rect.height + room }
        : { ...rect, height: rect.height + room }

const growSides = (rect: SpaceUpdateFrame, rooms: SpaceGrowSides) =>
  SIDES.reduce((current, side) => growSide(current, side, rooms[side]), rect)

/** Distance from `rect`'s edge on `side` out to `obstacle` along that side's axis (≥ 0 ahead). */
function axisDistance(rect: SpaceUpdateFrame, side: SpaceGrowSide, obstacle: SpaceUpdateFrame) {
  switch (side) {
    case 'left':
      return rect.x - (obstacle.x + obstacle.width)
    case 'right':
      return obstacle.x - (rect.x + rect.width)
    case 'top':
      return rect.y - (obstacle.y + obstacle.height)
    case 'bottom':
      return obstacle.y - (rect.y + rect.height)
  }
}

/** Whether `obstacle` lies directly ahead of `side`: their ranges across that side overlap. */
function isAhead(rect: SpaceUpdateFrame, side: SpaceGrowSide, obstacle: SpaceUpdateFrame) {
  const across =
    side === 'left' || side === 'right'
      ? obstacle.y < rect.y + rect.height && obstacle.y + obstacle.height > rect.y
      : obstacle.x < rect.x + rect.width && obstacle.x + obstacle.width > rect.x
  return across && axisDistance(rect, side, obstacle) >= 0
}

/**
 * How far `side` may move out before it comes within `gap` of `obstacle`. Only an obstacle
 * directly ahead limits a side (the distance along the growth axis minus the gap, never below 0):
 * growing a side never brings the Space closer to something beside it or diagonal to it on the
 * axis that separates them.
 */
function roomOnSide(
  rect: SpaceUpdateFrame,
  side: SpaceGrowSide,
  obstacle: SpaceUpdateFrame,
  gap: number,
) {
  return isAhead(rect, side, obstacle)
    ? Math.max(0, Math.floor(axisDistance(rect, side, obstacle) - gap))
    : Number.POSITIVE_INFINITY
}

const obstacleRef = (
  obstacle: Obstacle,
  rect: SpaceUpdateFrame,
  side: SpaceGrowSide,
): SpaceGrowObstacle => ({
  kind: obstacle.kind,
  id: obstacle.id,
  name: obstacle.name,
  distance: Math.max(0, axisDistance(rect, side, obstacle.rect)),
})

interface AncestorConflict {
  ancestor: AncestorObstacles
  obstacle: Obstacle
  side: SpaceGrowSide
}

/**
 * The first obstacle a grown ancestor would newly reach when the target takes `rect`: by the
 * same rule as the target's own sides, an ancestor side that moves out may not come within the
 * gap of an obstacle directly ahead of it, and the grown ancestor may not overlap any obstacle.
 * What an ancestor already overlapped stays as it was.
 */
function ancestorConflict(
  workspace: NodeControlWorkspace,
  spaceId: string,
  rect: SpaceUpdateFrame,
  ancestors: AncestorObstacles[],
): AncestorConflict | null {
  if (ancestors.length === 0) {
    return null
  }
  const spaces = workspace.spaces.map(space => (space.id === spaceId ? { ...space, rect } : space))
  const grownById = new Map(
    growSpaceAncestors(spaces, spaceId, CHILD_PADDING).map(space => [space.id, space.rect]),
  )
  for (const ancestor of ancestors) {
    const grown = grownById.get(ancestor.id)
    const old = ancestor.rect
    if (!grown) {
      continue
    }
    const moved: SpaceGrowSides = {
      left: old.x - grown.x,
      top: old.y - grown.y,
      right: grown.x + grown.width - (old.x + old.width),
      bottom: grown.y + grown.height - (old.y + old.height),
    }
    if (SIDES.every(side => moved[side] <= 0)) {
      continue
    }
    for (const obstacle of ancestor.obstacles) {
      if (rectsOverlap(old, obstacle.rect)) {
        continue
      }
      const gap = GROW_GAP[obstacle.kind]
      const side = SIDES.find(
        candidate =>
          moved[candidate] > 0 && moved[candidate] > roomOnSide(old, candidate, obstacle.rect, gap),
      )
      if (side) {
        return { ancestor, obstacle, side }
      }
      if (rectsOverlap(grown, obstacle.rect)) {
        const corner = SIDES.find(candidate => moved[candidate] > 0)!
        return { ancestor, obstacle, side: corner }
      }
    }
  }
  return null
}

interface SideLimit {
  room: number
  by: SpaceGrowLimit['by'] | null
}

/**
 * `space update --grow n`: each side moves out by n, or as far as it can without coming within
 * the placement gap of a loose node or (unless allowOverlap) a sibling Space directly ahead of it.
 * Every side is judged against the Space as it is. Two free sides can still meet an obstacle
 * diagonal to the Space in the grown corner: then, of the two sides that form that corner, the
 * one that loses less growth stops the gap short of the obstacle on its own axis (repeated until
 * the grown rectangle overlaps nothing; each step only shrinks a side, so it ends). The ancestors
 * a nested Space grows are part of the plan: what an ancestor would reach by the same rule limits
 * the side too (never a refusal). Pure.
 */
export function planSpaceGrow(
  workspace: NodeControlWorkspace,
  spaceId: string,
  amount: number,
  allowOverlap: boolean,
): SpaceGrowPlan {
  const target = workspace.spaces.find(space => space.id === spaceId)!
  const original = { ...target.rect! }
  // What the Space already overlaps is not in the way of its growth (it stays as it was).
  const obstacles = growObstacles(workspace, spaceId, allowOverlap).filter(
    obstacle => !rectsOverlap(original, obstacle.rect),
  )
  const ancestors = ancestorObstacles(workspace, spaceId, allowOverlap)
  const limits = Object.fromEntries(
    SIDES.map(side => {
      const limit: SideLimit = { room: amount, by: null }
      for (const obstacle of obstacles) {
        const room = roomOnSide(original, side, obstacle.rect, GROW_GAP[obstacle.kind])
        if (room < limit.room) {
          limit.room = room
          limit.by = obstacleRef(obstacle, original, side)
        }
      }
      return [side, limit]
    }),
  ) as Record<SpaceGrowSide, SideLimit>
  const rooms = () =>
    Object.fromEntries(SIDES.map(side => [side, limits[side].room])) as SpaceGrowSides
  // The grown corner: shrink one of the two sides that reach a diagonal obstacle.
  for (let overlapping = true; overlapping; ) {
    overlapping = false
    const grownRect = growSides(original, rooms())
    for (const obstacle of obstacles) {
      if (!rectsOverlap(grownRect, obstacle.rect)) {
        continue
      }
      overlapping = true
      const gap = GROW_GAP[obstacle.kind]
      const horizontal: SpaceGrowSide = obstacle.rect.x < original.x ? 'left' : 'right'
      const vertical: SpaceGrowSide = obstacle.rect.y < original.y ? 'top' : 'bottom'
      const clamp = (side: SpaceGrowSide) =>
        Math.max(0, Math.floor(axisDistance(original, side, obstacle.rect) - gap))
      const loss = (side: SpaceGrowSide) => limits[side].room - clamp(side)
      const side = loss(horizontal) <= loss(vertical) ? horizontal : vertical
      limits[side] = { room: clamp(side), by: obstacleRef(obstacle, original, side) }
      break
    }
  }
  // Growing further only grows the ancestors further: find the largest room that is clear.
  let rect = original
  for (const side of SIDES) {
    const limit = limits[side]
    const first = ancestorConflict(workspace, spaceId, growSide(rect, side, limit.room), ancestors)
    if (first) {
      let conflict = first
      let low = 0
      let high = limit.room - 1
      while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        const found = ancestorConflict(workspace, spaceId, growSide(rect, side, mid), ancestors)
        if (found) {
          high = mid - 1
          conflict = found
        } else {
          low = mid
        }
      }
      const { ancestor, obstacle } = conflict
      limits[side] = {
        room: Math.max(0, low),
        by: {
          kind: 'parent',
          id: ancestor.id,
          name: ancestor.name,
          by: obstacleRef(obstacle, ancestor.rect, conflict.side),
        },
      }
    }
    rect = growSide(rect, side, limits[side].room)
  }
  const grown = rooms()
  const limitedBy = SIDES.flatMap(side => {
    const by = limits[side].by
    return by && grown[side] < amount ? [{ side, wanted: amount, got: grown[side], by }] : []
  })
  return { frame: rect, grown, limitedBy }
}
