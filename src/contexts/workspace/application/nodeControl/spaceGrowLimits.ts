import type {
  SpaceGrowBlocker,
  SpaceGrowSide,
  SpaceGrowSides,
  SpaceUpdateFrame,
  UpdateSpaceInput,
} from '../../../../shared/contracts/dto/spaceUpdate'
import { createAppError } from '../../../../shared/errors/appError'
import { collectAncestorSpaces } from '../../../space/application'
import { SPACE_NODE_PADDING } from '../../domain/workspaceSpaceLayout'
import type { NodeControlWorkspace } from './nodeControlState'
import { nodeNearSpaceRects } from './nodeNearSpaceRects'

export const GROW_LIMITED_WARNING = 'grow_limited'
/** The gap a grown side keeps from what stopped it: the canvas padding around a Space's nodes. */
const GROW_GAP = SPACE_NODE_PADDING
const SIDES: SpaceGrowSide[] = ['left', 'right', 'top', 'bottom']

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
 * node or (unless allowOverlap) overlapping a sibling Space, keeping the canvas gap. Pure.
 */
export function planSpaceGrow(
  workspace: NodeControlWorkspace,
  spaceId: string,
  amount: number,
  allowOverlap: boolean,
): SpaceGrowPlan {
  const target = workspace.spaces.find(space => space.id === spaceId)!
  const obstacles = growObstacles(workspace, spaceId, allowOverlap)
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
    grown[side] = room
    if (blocker) {
      limitedBy.push({ side, kind: blocker.kind, id: blocker.id, name: blocker.name })
    }
    rect =
      side === 'left'
        ? { ...rect, x: rect.x - room, width: rect.width + room }
        : side === 'right'
          ? { ...rect, width: rect.width + room }
          : side === 'top'
            ? { ...rect, y: rect.y - room, height: rect.height + room }
            : { ...rect, height: rect.height + room }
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
