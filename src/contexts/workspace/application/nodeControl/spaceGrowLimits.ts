import type {
  SpaceGrowBlocker,
  SpaceGrowSide,
  SpaceGrowSides,
  SpaceUpdateFrame,
  UpdateSpaceInput,
} from '../../../../shared/contracts/dto/spaceUpdate'
import { createAppError } from '../../../../shared/errors/appError'
import { collectAncestorSpaces, growSpaceAncestors, rectsOverlap } from '../../../space/application'
import { SPACE_NODE_PADDING } from '../../domain/workspaceSpaceLayout'
import type { NodeControlWorkspace } from './nodeControlState'
import { nodeNearSpaceRects } from './nodeNearSpaceRects'

export const GROW_LIMITED_WARNING = 'grow_limited'
/** The gap a grown side keeps from what stopped it: the canvas padding around a Space's nodes. */
const GROW_GAP = SPACE_NODE_PADDING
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
  limitedBy: SpaceGrowBlocker[]
}

export const sidesSum = (sides: SpaceGrowSides) =>
  sides.left + sides.top + sides.right + sides.bottom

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
    return [{ id: ancestor.id, rect: ancestor.rect, obstacles }]
  })
}

const inflate = (rect: SpaceUpdateFrame, by: number): SpaceUpdateFrame => ({
  x: rect.x - by,
  y: rect.y - by,
  width: rect.width + 2 * by,
  height: rect.height + 2 * by,
})

/**
 * The first obstacle a grown ancestor would newly reach when the target takes `rect`: an
 * ancestor that grows must not overlap an obstacle, nor come within GROW_GAP of one it kept
 * clear of before.
 */
function ancestorConflict(
  workspace: NodeControlWorkspace,
  spaceId: string,
  rect: SpaceUpdateFrame,
  ancestors: AncestorObstacles[],
): Obstacle | null {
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
    if (
      !grown ||
      (grown.x === old.x &&
        grown.y === old.y &&
        grown.width === old.width &&
        grown.height === old.height)
    ) {
      continue
    }
    for (const obstacle of ancestor.obstacles) {
      const near = inflate(obstacle.rect, GROW_GAP)
      if (
        rectsOverlap(grown, obstacle.rect) ||
        (rectsOverlap(grown, near) && !rectsOverlap(old, near))
      ) {
        return obstacle
      }
    }
  }
  return null
}

const growSide = (rect: SpaceUpdateFrame, side: SpaceGrowSide, room: number): SpaceUpdateFrame =>
  side === 'left'
    ? { ...rect, x: rect.x - room, width: rect.width + room }
    : side === 'right'
      ? { ...rect, width: rect.width + room }
      : side === 'top'
        ? { ...rect, y: rect.y - room, height: rect.height + room }
        : { ...rect, height: rect.height + room }

/** Room on one side before an obstacle (kept GROW_GAP away) that lies across that side. */
function roomOnSide(rect: SpaceUpdateFrame, side: SpaceGrowSide, obstacle: SpaceUpdateFrame) {
  const o = {
    left: obstacle.x - GROW_GAP,
    top: obstacle.y - GROW_GAP,
    right: obstacle.x + obstacle.width + GROW_GAP,
    bottom: obstacle.y + obstacle.height + GROW_GAP,
  }
  const horizontal = side === 'left' || side === 'right'
  const across = horizontal
    ? o.top < rect.y + rect.height && o.bottom > rect.y
    : o.left < rect.x + rect.width && o.right > rect.x
  if (!across) {
    return Number.POSITIVE_INFINITY
  }
  switch (side) {
    case 'left':
      return o.left < rect.x ? rect.x - o.right : Number.POSITIVE_INFINITY
    case 'right':
      return o.right > rect.x + rect.width
        ? o.left - (rect.x + rect.width)
        : Number.POSITIVE_INFINITY
    case 'top':
      return o.top < rect.y ? rect.y - o.bottom : Number.POSITIVE_INFINITY
    case 'bottom':
      return o.bottom > rect.y + rect.height
        ? o.top - (rect.y + rect.height)
        : Number.POSITIVE_INFINITY
  }
}

/**
 * `space update --grow n`: each side moves out by n, or as far as it can without covering a loose
 * node or (unless allowOverlap) overlapping a sibling Space, keeping the canvas gap. The ancestors
 * a nested Space grows are part of the plan: what an ancestor would reach limits the side too
 * (never a refusal). Pure.
 */
export function planSpaceGrow(
  workspace: NodeControlWorkspace,
  spaceId: string,
  amount: number,
  allowOverlap: boolean,
): SpaceGrowPlan {
  const target = workspace.spaces.find(space => space.id === spaceId)!
  const obstacles = growObstacles(workspace, spaceId, allowOverlap)
  const ancestors = ancestorObstacles(workspace, spaceId, allowOverlap)
  let rect = { ...target.rect! }
  const grown: SpaceGrowSides = { left: 0, top: 0, right: 0, bottom: 0 }
  const limitedBy: SpaceGrowBlocker[] = []
  for (const side of SIDES) {
    let room = amount
    let blocker: Obstacle | null = null
    for (const obstacle of obstacles) {
      const available = Math.max(0, Math.floor(roomOnSide(rect, side, obstacle.rect)))
      if (available < room) {
        room = available
        blocker = obstacle
      }
    }
    // Growing further only grows the ancestors further: find the largest room that is clear.
    const ancestorBlocker = ancestorConflict(
      workspace,
      spaceId,
      growSide(rect, side, room),
      ancestors,
    )
    if (ancestorBlocker) {
      blocker = ancestorBlocker
      let low = 0
      let high = room - 1
      while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        const conflict = ancestorConflict(workspace, spaceId, growSide(rect, side, mid), ancestors)
        if (conflict) {
          high = mid - 1
        } else {
          low = mid
        }
      }
      room = Math.max(0, low)
    }
    grown[side] = room
    if (blocker) {
      limitedBy.push({ side, kind: blocker.kind, id: blocker.id, name: blocker.name })
    }
    rect = growSide(rect, side, room)
  }
  return { frame: rect, grown, limitedBy }
}

/** No side can grow: lead with a move to open canvas, then the same grow; the opt-in last. */
export function growBlockedError(
  workspace: NodeControlWorkspace,
  spaceId: string,
  input: UpdateSpaceInput,
  limitedBy: SpaceGrowBlocker[],
) {
  const target = workspace.spaces.find(space => space.id === spaceId)!
  const amount = input.grow!
  const rights = [
    ...workspace.spaces.flatMap(space => (space.rect ? [space.rect.x + space.rect.width] : [])),
    ...workspace.nodes.map(node => node.position.x + node.width),
  ]
  const freeX = Math.ceil(Math.max(...rights) + GROW_GAP + amount)
  const freeY = Math.round(target.rect!.y)
  const blockers = limitedBy
    .map(item => `${item.side}: ${item.kind} ${JSON.stringify(item.name)} (${item.id})`)
    .join(', ')
  const sibling = limitedBy.some(item => item.kind === 'space')
  return createAppError('layout.would_overlap', {
    debugMessage: `Space ${JSON.stringify(target.name || target.id)} (${target.id}) cannot grow: every side is already within ${GROW_GAP} of something it must not cover (${blockers}). Nothing was changed.`,
    details: {
      reason: 'grow_blocked',
      limitedBy,
      next: [
        `opencove space move --space ${spaceId} --x ${freeX} --y ${freeY}`,
        `opencove space update --space ${spaceId} --grow ${amount}`,
        ...(sibling
          ? [`opencove space update --space ${spaceId} --grow ${amount} --allow-overlap`]
          : []),
      ],
    },
  })
}
