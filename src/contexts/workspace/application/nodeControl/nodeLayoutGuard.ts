import {
  collectAncestorSpaces,
  findNewSiblingSpaceOverlaps,
  isRectInsideRect,
  rectsOverlap,
  type RectLike,
  type SpaceOverlapPair,
} from '../../../space/application'
import { createAppError } from '../../../../shared/errors/appError'
import type { NodeControlWorkspace } from './nodeControlState'
import { nodeNearSpaceRects } from './nodeNearSpaceRects'

export const SPACE_OVERLAP_WARNING = 'space_overlap'

export type NodeLayoutWarning = typeof SPACE_OVERLAP_WARNING

/** Nodes whose rectangles the caller wrote, and the container they belong to after the write. */
export interface PlacedNodes {
  nodeIds: string[]
  destinationId: string | null
  /** node.move: the rectangle must lie inside the destination instead of growing it. */
  insideDestination?: boolean
}

/** The rectangles the canvas shows: a Space without a stored rect uses its members' bounds. */
function shownSpaces(workspace: NodeControlWorkspace) {
  const derived = nodeNearSpaceRects(workspace)
  return workspace.spaces.map(space => ({ ...space, rect: space.rect ?? derived.get(space.id) }))
}

/** New sibling-Space overlaps between the rectangles the canvas shows before and after. */
export function findShownSiblingOverlaps(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
): SpaceOverlapPair[] {
  return findNewSiblingSpaceOverlaps(shownSpaces(before), shownSpaces(after))
}

function moveCommand(nodeIds: string[], suffix: string) {
  return `opencove node move ${nodeIds.map(id => `--node ${id}`).join(' ')} ${suffix}`
}

/** An explicit rectangle must be visibly inside its destination and inside no other Space. */
function assertExplicitRectangles(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  placed: PlacedNodes,
) {
  const { destinationId, nodeIds } = placed
  const rects: RectLike[] = after.nodes
    .filter(node => nodeIds.includes(node.id))
    .map(node => ({ ...node.position, width: node.width, height: node.height }))
  const derived = nodeNearSpaceRects(before)
  const allowed = new Set(
    destinationId
      ? [destinationId, ...collectAncestorSpaces(before.spaces, destinationId).map(s => s.id)]
      : [],
  )
  const destinationRect = destinationId ? derived.get(destinationId) : null
  if (
    placed.insideDestination &&
    destinationRect &&
    rects.some(rect => !isRectInsideRect(rect, destinationRect))
  ) {
    throw createAppError('common.invalid_input', {
      debugMessage: `The requested position lies outside Space ${JSON.stringify(destinationId)} (x ${destinationRect.x}, y ${destinationRect.y}, width ${destinationRect.width}, height ${destinationRect.height}). Coordinates must place the nodes inside their destination. Nothing was changed.`,
      details: {
        reason: 'outside_destination',
        destinationRect,
        next: [moveCommand(nodeIds, `--to ${destinationId}`)],
      },
    })
  }
  for (const space of before.spaces) {
    const rect = derived.get(space.id)
    if (allowed.has(space.id) || !rect || !rects.some(item => rectsOverlap(item, rect))) {
      continue
    }
    throw createAppError('common.invalid_input', {
      debugMessage: `The requested position lies inside Space ${JSON.stringify(space.name)} (${space.id}), not ${destinationId ? `only in Space ${JSON.stringify(destinationId)}` : 'on the open root canvas'}. Coordinates never change membership. Nothing was changed.`,
      details: {
        reason: 'inside_other_space',
        spaceId: space.id,
        next: [
          moveCommand(nodeIds, `--to ${space.id}`),
          moveCommand(nodeIds, destinationId ? `--to ${destinationId}` : '--root-canvas'),
        ],
      },
    })
  }
}

/**
 * The one canvas layout guard for every CLI write (node move/update/create, space
 * move/update/create). Rectangles compared are the ones the canvas shows, before and after.
 * Explicit geometry is refused when it makes sibling Spaces newly overlap, or when it puts
 * `placed` nodes inside a Space they do not belong to (coordinates never change membership);
 * allowOverlap accepts either with a warning. Automatic placement never refuses: its solver
 * already preferred free slots, so a remaining overlap is only a warning.
 */
export function guardNodeLayout(options: {
  before: NodeControlWorkspace
  after: NodeControlWorkspace
  explicit: boolean
  allowOverlap?: boolean
  placed?: PlacedNodes
  next?: (spaceIds: string[]) => string[]
}): NodeLayoutWarning[] {
  const refuse = options.explicit && !options.allowOverlap
  const overlaps = findShownSiblingOverlaps(options.before, options.after)
  if (overlaps.length && refuse) {
    throw overlapError(options.after, overlaps, options.next)
  }
  let intrudes = false
  if (options.explicit && options.placed?.nodeIds.length) {
    try {
      assertExplicitRectangles(options.before, options.after, options.placed)
    } catch (error) {
      if (refuse) {
        throw error
      }
      intrudes = true
    }
  }
  return overlaps.length || intrudes ? [SPACE_OVERLAP_WARNING] : []
}

function overlapError(
  after: NodeControlWorkspace,
  overlaps: SpaceOverlapPair[],
  next?: (spaceIds: string[]) => string[],
) {
  const names = new Map(after.spaces.map(space => [space.id, space.name]))
  const label = (id: string) => `${JSON.stringify(names.get(id) ?? id)} (${id})`
  const first = overlaps[0]
  return createAppError('layout.would_overlap', {
    debugMessage:
      `These coordinates would make Space ${label(first.spaceId)} overlap its sibling Space ${label(first.otherSpaceId)}` +
      `${overlaps.length > 1 ? ` (and ${overlaps.length - 1} more pair${overlaps.length > 2 ? 's' : ''})` : ''}. ` +
      'Coordinates never change which Space a node belongs to. Nothing was changed.',
    details: {
      reason: 'sibling_space_overlap',
      overlaps,
      next: next?.([...new Set(overlaps.flatMap(pair => [pair.spaceId, pair.otherSpaceId]))]) ?? [],
    },
  })
}
