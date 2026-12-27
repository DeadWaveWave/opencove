import {
  collectAncestorSpaces,
  findNewSiblingSpaceOverlaps,
  isRectInsideRect,
  rectsOverlap,
  type RectLike,
  type SpaceOverlapPair,
} from '../../../space/application'
import { createAppError } from '../../../../shared/errors/appError'
import {
  CANVAS_COORDINATE_LIMIT,
  isInCanvasDomain,
} from '../../../../shared/contracts/controlSurface/operations/canvasDomain'
import type { NodeControlWorkspace } from './nodeControlState'
import { nodeNearSpaceRects } from './nodeNearSpaceRects'

export const SPACE_OVERLAP_WARNING = 'space_overlap' as const

/**
 * Automatic placement left a Space newly covering a node it does not own. Like `space_overlap`,
 * it is reported only when push-away could not clear it (`nodePlacementPushAway.ts`).
 */
export const SPACE_COVERS_NODE_WARNING = 'space_covers_node' as const

export type NodeLayoutWarning = typeof SPACE_OVERLAP_WARNING | typeof SPACE_COVERS_NODE_WARNING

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

/** `opencove node move --node a --node b <suffix>`; none for no node (never an empty --node). */
export function nodeMoveCommands(nodeIds: string[], suffix: string): string[] {
  return nodeIds.length
    ? [['opencove node move', ...nodeIds.map(id => `--node ${id}`), suffix].join(' ')]
    : []
}

type Rect = RectLike

function rectOf(node: NodeControlWorkspace['nodes'][number]): Rect {
  return { ...node.position, width: node.width, height: node.height }
}

/** Area two rectangles share; 0 when they only touch. */
function intersectionArea(a: Rect, b: Rect): number {
  if (!rectsOverlap(a, b)) {
    return 0
  }
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

/** A write creates or enlarges an intrusion; leaving it or reducing it passes. */
const EPSILON = 0.5
const grows = (before: number, after: number) => after > before + EPSILON

/** Names as the canvas shows them; the IDs go in `details` and `next`. */
function spaceLabel(workspace: NodeControlWorkspace, spaceId: string | null) {
  const space = workspace.spaces.find(candidate => candidate.id === spaceId)
  return space ? `Space ${JSON.stringify(space.name || space.id)}` : 'the root canvas'
}

function nodeLabel(node: NodeControlWorkspace['nodes'][number]) {
  return JSON.stringify(node.title || node.id)
}

/**
 * An explicit rectangle must be visibly inside its destination, and must not newly enter (or
 * enter further) a Space it does not belong to. A node that already sat inside a foreign Space
 * may stay or move out; it may not go deeper. Never waivable: coordinates never change membership.
 */
function assertExplicitRectangles(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  placed: PlacedNodes,
) {
  const { destinationId, nodeIds } = placed
  const placedNodes = after.nodes.filter(node => nodeIds.includes(node.id))
  const beforeById = new Map(before.nodes.map(node => [node.id, node]))
  const derivedBefore = nodeNearSpaceRects(before)
  const derivedAfter = nodeNearSpaceRects(after)
  const allowed = new Set(
    destinationId
      ? [destinationId, ...collectAncestorSpaces(after.spaces, destinationId).map(s => s.id)]
      : [],
  )
  const destinationRect = destinationId
    ? (derivedBefore.get(destinationId) ?? derivedAfter.get(destinationId))
    : null
  if (
    placed.insideDestination &&
    destinationRect &&
    placedNodes.some(node => !isRectInsideRect(rectOf(node), destinationRect))
  ) {
    throw createAppError('common.invalid_input', {
      debugMessage: `The requested position lies outside ${spaceLabel(after, destinationId)} (x ${destinationRect.x}, y ${destinationRect.y}, width ${destinationRect.width}, height ${destinationRect.height}). Coordinates must place the nodes inside their destination. Nothing was changed.`,
      details: {
        reason: 'outside_destination',
        destinationId,
        destinationRect,
        next: nodeMoveCommands(nodeIds, `--to ${destinationId}`),
      },
    })
  }
  for (const space of after.spaces) {
    const rectAfter = derivedAfter.get(space.id)
    if (allowed.has(space.id) || !rectAfter) {
      continue
    }
    const rectBefore = derivedBefore.get(space.id)
    const node = placedNodes.find(candidate => {
      const previous = beforeById.get(candidate.id)
      const was = previous && rectBefore ? intersectionArea(rectOf(previous), rectBefore) : 0
      return grows(was, intersectionArea(rectOf(candidate), rectAfter))
    })
    if (!node) {
      continue
    }
    throw createAppError('common.invalid_input', {
      debugMessage: `The requested position puts node ${nodeLabel(node)} inside ${spaceLabel(after, space.id)}, but it belongs to ${spaceLabel(after, destinationId)}. Coordinates never change membership; --allow-overlap does not apply. Nothing was changed.`,
      details: {
        reason: 'inside_other_space',
        spaceId: space.id,
        nodeId: node.id,
        destinationId,
        next: [
          ...nodeMoveCommands(nodeIds, `--to ${space.id}`),
          // Moving nodes to the container they already belong to is a no-op (node update).
          ...(nodeIds.every(
            id => before.nodes.some(n => n.id === id) && containerOf(before, id) === destinationId,
          )
            ? []
            : nodeMoveCommands(nodeIds, destinationId ? `--to ${destinationId}` : '--root-canvas')),
        ],
      },
    })
  }
}

/** The Space a node belongs to, or null on the root canvas. */
function containerOf(workspace: NodeControlWorkspace, nodeId: string): string | null {
  return workspace.spaces.find(space => space.nodeIds.includes(nodeId))?.id ?? null
}

export interface CoveredNode {
  spaceId: string
  nodeId: string
}

/**
 * Nodes that a Space newly covers (or covers further) without being their member: loose nodes
 * at the Space's own level, on the root canvas or directly in one of its ancestors. Nodes in other
 * Spaces are the sibling-overlap rule's concern.
 */
export function findNewlyCoveredNodes(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  ignoreNodeIds: ReadonlySet<string> = new Set(),
): CoveredNode[] {
  const derivedBefore = nodeNearSpaceRects(before)
  const derivedAfter = nodeNearSpaceRects(after)
  const beforeById = new Map(before.nodes.map(node => [node.id, node]))
  // The first Space listing a node owns it, as `containerOf` reads it.
  const ownerAfter = new Map<string, string>()
  for (const space of after.spaces) {
    space.nodeIds.forEach(nodeId => ownerAfter.has(nodeId) || ownerAfter.set(nodeId, space.id))
  }
  const covered: CoveredNode[] = []
  for (const space of after.spaces) {
    const rectAfter = derivedAfter.get(space.id)
    if (!rectAfter) {
      continue
    }
    const rectBefore = derivedBefore.get(space.id) ?? null
    const levels = new Set<string | null>([
      null,
      ...collectAncestorSpaces(after.spaces, space.id).map(ancestor => ancestor.id),
    ])
    for (const node of after.nodes) {
      if (ignoreNodeIds.has(node.id) || !levels.has(ownerAfter.get(node.id) ?? null)) {
        continue
      }
      const previous = beforeById.get(node.id)
      const was = previous && rectBefore ? intersectionArea(rectOf(previous), rectBefore) : 0
      if (grows(was, intersectionArea(rectOf(node), rectAfter))) {
        covered.push({ spaceId: space.id, nodeId: node.id })
      }
    }
  }
  return covered
}

function coverError(
  after: NodeControlWorkspace,
  covered: CoveredNode[],
  next?: (covered: CoveredNode[]) => string[],
) {
  const first = covered[0]
  const node = after.nodes.find(candidate => candidate.id === first.nodeId)!
  const nodeIds = [...new Set(covered.map(item => item.nodeId))]
  return createAppError('layout.would_overlap', {
    debugMessage:
      `This would draw ${spaceLabel(after, first.spaceId)} over node ${nodeLabel(node)}` +
      `${nodeIds.length > 1 ? ` (and ${nodeIds.length - 1} more node${nodeIds.length > 2 ? 's' : ''})` : ''}, which is not its member. ` +
      'Coordinates never change membership; --allow-overlap does not apply. Nothing was changed.',
    details: {
      reason: 'covers_node',
      spaceId: first.spaceId,
      nodeIds,
      next: next?.(covered) ?? [
        `opencove node move --node ${first.nodeId} --to ${first.spaceId}`,
        `opencove space move --space ${first.spaceId} --near ${first.nodeId}`,
      ],
    },
  })
}

/**
 * The one canvas layout guard for every CLI write (node move/update/create, space
 * move/update/create). Rectangles compared are the ones the canvas shows, before and after.
 * Explicit geometry is refused when it makes sibling Spaces newly overlap (allowOverlap accepts
 * that with a warning), when it puts `placed` nodes further inside a Space they do not belong
 * to, or when a Space newly covers a loose node that is not its member. The last two are about
 * membership and are never waivable. Automatic placement never refuses: it prefers slots whose
 * growth is clear, otherwise grows and pushes the neighbours aside as the canvas does; a new
 * sibling overlap or covered node that the push could not clear is only a warning. Overlaps that
 * were already on the canvas and did not grow are not reported.
 */
const sameFrame = (a: RectLike | null | undefined, b: RectLike | null | undefined) =>
  !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/**
 * Per-call bounds (`canvasDomain.ts`) keep each input in range, but repeated grows or moves add
 * up. A write whose changed Space or node would end outside the canvas domain is refused, never
 * waived: the layout planners are only meant for canvases inside it.
 */
export function assertInCanvasDomain(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
): void {
  const beforeSpaces = new Map(before.spaces.map(space => [space.id, space.rect]))
  const beforeNodes = new Map(before.nodes.map(node => [node.id, node]))
  const outside: { kind: 'Space' | 'node'; name: string }[] = []
  for (const space of after.spaces) {
    if (
      space.rect &&
      !sameFrame(space.rect, beforeSpaces.get(space.id)) &&
      !isInCanvasDomain(space.rect)
    ) {
      outside.push({ kind: 'Space', name: space.name || space.id })
    }
  }
  for (const node of after.nodes) {
    const rect = { ...node.position, width: node.width, height: node.height }
    const old = beforeNodes.get(node.id)
    const was = old ? { ...old.position, width: old.width, height: old.height } : null
    if (!sameFrame(rect, was) && !isInCanvasDomain(rect)) {
      outside.push({ kind: 'node', name: node.title || node.id })
    }
  }
  if (outside.length === 0) {
    return
  }
  const first = outside[0]
  throw createAppError('common.invalid_input', {
    debugMessage:
      `${first.kind} ${JSON.stringify(first.name)} would end outside the canvas ` +
      `(every edge within ±${CANVAS_COORDINATE_LIMIT}). ` +
      'Nothing was changed.',
    details: { reason: 'outside_canvas_domain', outside },
  })
}

export function guardNodeLayout(options: {
  before: NodeControlWorkspace
  after: NodeControlWorkspace
  explicit: boolean
  allowOverlap?: boolean
  placed?: PlacedNodes
  next?: (spaceIds: string[]) => string[]
  /** Commands for a covered non-member node; defaults to making it a member or moving away. */
  coverNext?: (covered: CoveredNode[]) => string[]
}): NodeLayoutWarning[] {
  assertInCanvasDomain(options.before, options.after)
  const overlaps = findShownSiblingOverlaps(options.before, options.after)
  if (!options.explicit) {
    // Automatic placement never fails for layout reasons: what it could not avoid is a warning.
    const covered = findNewlyCoveredNodes(options.before, options.after)
    return [
      ...(overlaps.length ? [SPACE_OVERLAP_WARNING] : []),
      ...(covered.length ? [SPACE_COVERS_NODE_WARNING] : []),
    ]
  }
  const assertMembership = () => {
    if (options.placed?.nodeIds.length) {
      assertExplicitRectangles(options.before, options.after, options.placed)
    }
    const covered = findNewlyCoveredNodes(
      options.before,
      options.after,
      new Set(options.placed?.nodeIds ?? []),
    )
    if (covered.length) {
      throw coverError(options.after, covered, options.coverNext)
    }
  }
  // The membership refusals come first: they are never waivable, so a caller is never sent to
  // --allow-overlap for a write that would still be refused with it.
  assertMembership()
  if (overlaps.length && !options.allowOverlap) {
    throw overlapError(options, overlaps)
  }
  return overlaps.length ? [SPACE_OVERLAP_WARNING] : []
}

/** The Space of a pair that this write moved or resized names the sentence; the other is hit. */
function movedFirst(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  pair: SpaceOverlapPair,
) {
  const changed = (spaceId: string) => {
    const was = before.spaces.find(space => space.id === spaceId)?.rect ?? null
    const now = after.spaces.find(space => space.id === spaceId)?.rect ?? null
    return !sameFrame(now, was)
  }
  return !changed(pair.spaceId) && changed(pair.otherSpaceId)
    ? { mover: pair.otherSpaceId, other: pair.spaceId }
    : { mover: pair.spaceId, other: pair.otherSpaceId }
}

function overlapError(
  options: {
    before: NodeControlWorkspace
    after: NodeControlWorkspace
    placed?: PlacedNodes
    next?: (spaceIds: string[]) => string[]
  },
  overlaps: SpaceOverlapPair[],
) {
  const { after, next } = options
  const { mover, other } = movedFirst(options.before, after, overlaps[0])
  // Membership is a node's question; a Space that moves keeps every member it has.
  const membership = options.placed?.nodeIds.length
    ? 'Coordinates never change which Space a node belongs to. '
    : ''
  return createAppError('layout.would_overlap', {
    debugMessage:
      `These coordinates would make ${spaceLabel(after, mover)} overlap its sibling ${spaceLabel(after, other)}` +
      `${overlaps.length > 1 ? ` (and ${overlaps.length - 1} more pair${overlaps.length > 2 ? 's' : ''})` : ''}. ` +
      `${membership}Nothing was changed.`,
    details: {
      reason: 'sibling_space_overlap',
      overlaps,
      next: next?.([...new Set(overlaps.flatMap(pair => [pair.spaceId, pair.otherSpaceId]))]) ?? [],
    },
  })
}
