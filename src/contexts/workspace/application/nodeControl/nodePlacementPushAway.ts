import type { PushedBystander } from '../../../../shared/contracts/dto/workspaceBootstrap'
import type { RectLike } from '../../../space/application'
import { expandSpaceToFitOwnedNodesAndPushAway } from '../../domain/spaceExpandPushAway'
import { SPACE_NODE_PADDING } from '../../domain/workspaceSpaceLayout'
import type { NodeControlNode, NodeControlWorkspace } from './nodeControlState'
import { growNodeCreationSpaces } from './nodeCreateSpaceGrowth'
import { findNewlyCoveredNodes, findShownSiblingOverlaps } from './nodeLayoutGuard'
import { nodeNearSpaceRects } from './nodeNearSpaceRects'

type ShownRects = ReturnType<typeof nodeNearSpaceRects>

const rectOf = (node: NodeControlNode): RectLike => ({
  ...node.position,
  width: node.width,
  height: node.height,
})

const sameRect = (a: RectLike | null | undefined, b: RectLike | null | undefined) =>
  a === b ||
  (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)

function branchOf(workspace: NodeControlWorkspace, spaceId: string): Set<string> {
  const branch = new Set<string>()
  let current: string | null = spaceId
  while (current && !branch.has(current)) {
    branch.add(current)
    current = workspace.spaces.find(space => space.id === current)?.parentSpaceId ?? null
  }
  return branch
}

/** True when `after` newly overlaps sibling Spaces or newly covers a non-member node. */
function growthIntrudes(before: NodeControlWorkspace, after: NodeControlWorkspace): boolean {
  return (
    findShownSiblingOverlaps(before, after).length > 0 ||
    findNewlyCoveredNodes(before, after).length > 0
  )
}

/**
 * The canvas's expand-and-push-away step on a Worker snapshot: `spaceId` and its ancestors grow
 * around their content and every other Space (as a subtree, with its members) and every loose
 * node in the way is pushed aside. `workspace` already holds the placed nodes as members of
 * `spaceId`; `seedRects` are the shown rectangles before the placement. A Space without a stored
 * rectangle stays without one unless it grew (its shown bounds follow its moved members).
 */
export function growSpaceAndPushAway(
  workspace: NodeControlWorkspace,
  spaceId: string,
  seedRects: ShownRects,
): NodeControlWorkspace {
  const branch = branchOf(workspace, spaceId)
  const plan = expandSpaceToFitOwnedNodesAndPushAway({
    targetSpaceId: spaceId,
    spaces: workspace.spaces.map(space => ({
      ...space,
      rect: space.rect ?? seedRects.get(space.id) ?? null,
    })),
    nodeRects: workspace.nodes.map(node => ({ id: node.id, rect: rectOf(node) })),
    gap: 0,
  })
  const planned = new Map(plan.spaces.map(space => [space.id, space.rect]))
  return {
    ...workspace,
    spaces: workspace.spaces.map(space => {
      const rect = planned.get(space.id) ?? null
      if ((!space.rect && !branch.has(space.id)) || sameRect(rect, space.rect)) {
        return space
      }
      return { ...space, rect }
    }),
    nodes: workspace.nodes.map(node => {
      const position = plan.nodePositionById.get(node.id)
      return position && (position.x !== node.position.x || position.y !== node.position.y)
        ? { ...node, position }
        : node
    }),
  }
}

/**
 * The placement cost ceiling. Ranking growth and planning push-away cost O(G) per candidate slot
 * and up to O(G³) per push plan (G = Spaces plus loose nodes), on the Worker inside the mutation
 * queue. Up to this many groups placement ranks and pushes as the canvas does; beyond it, a
 * create or move takes the plain slot (the Space grows toward free canvas) and the layout guard
 * reports what it could not avoid (`space_overlap`, `space_covers_node`), as when no safe slot
 * exists. Measured: about 100–200 ms per automatic create at 200 groups on a 4-core machine.
 */
const PLACEMENT_PLANNING_GROUP_LIMIT = 200

/** Whether ranking and push-away planning stay within the cost ceiling for this canvas. */
export function placementPlanningAffordable(workspace: NodeControlWorkspace): boolean {
  let groups = workspace.spaces.length
  if (groups > PLACEMENT_PLANNING_GROUP_LIMIT) {
    return false
  }
  const members = new Set(workspace.spaces.flatMap(space => space.nodeIds))
  for (const node of workspace.nodes) {
    if (!members.has(node.id) && ++groups > PLACEMENT_PLANNING_GROUP_LIMIT) {
      return false
    }
  }
  return true
}

/**
 * Grows the Space that received automatically placed nodes. Growth that stays clear keeps the
 * Space's shape rule (only the edges needed, ancestors after). Growth that would newly overlap a
 * sibling Space or newly cover a node outside the Space's subtree is replaced by the canvas's
 * expand-and-push-away, so the write never produces a layout the app cannot. Explicit
 * coordinates never come here with `pushAway`: the layout guard refuses those instead.
 */
export function growPlacementSpaces(options: {
  /** The canvas before the placement. */
  before: NodeControlWorkspace
  /** The placed nodes at their new rectangles and memberships; no Space has grown yet. */
  placed: NodeControlWorkspace
  spaceId: string
  /** The rectangle the Space must contain (a node, or the bounding box of the placed nodes). */
  rect: RectLike
  seedRects: ShownRects | null
  pushAway: boolean
}): NodeControlWorkspace {
  const grown = {
    ...options.placed,
    spaces: growNodeCreationSpaces(
      options.placed,
      options.spaceId,
      options.rect,
      options.seedRects,
    ),
  }
  // Growth is the only way a placement can newly reach a neighbour: no grown Space, no check.
  const grew = grown.spaces.some((space, index) => space.rect !== options.placed.spaces[index].rect)
  if (
    !options.pushAway ||
    !grew ||
    !placementPlanningAffordable(options.before) ||
    !growthIntrudes(options.before, grown)
  ) {
    return grown
  }
  const seed = options.seedRects ?? nodeNearSpaceRects(options.before)
  if (
    !(
      options.placed.spaces.find(space => space.id === options.spaceId)?.rect ??
      seed.get(options.spaceId)
    )
  ) {
    return grown
  }
  return growSpaceAndPushAway(options.placed, options.spaceId, seed)
}

/**
 * The membership both canvases share, for Spaces drawn around their content on both sides: such a
 * Space keeps only the members it has before and after, so it is compared over the same content
 * and a member leaving or arriving never reads as the Space being pushed. A Space with a stored
 * rectangle on either side is shown by that rectangle and keeps its members.
 */
function sharedMembership(
  workspace: NodeControlWorkspace,
  other: NodeControlWorkspace,
): NodeControlWorkspace {
  const otherById = new Map(other.spaces.map(space => [space.id, space]))
  return {
    ...workspace,
    spaces: workspace.spaces.map(space => {
      const counterpart = otherById.get(space.id)
      if (space.rect || !counterpart || counterpart.rect) {
        return space
      }
      const kept = new Set(counterpart.nodeIds)
      return { ...space, nodeIds: space.nodeIds.filter(id => kept.has(id)) }
    }),
  }
}

/**
 * What a command pushed aside, from the canvas before and after the whole command (one function
 * for every command that reports `pushed`): Spaces outside the grown branch whose shown position
 * moved (descendants of a pushed Space included; a Space without a stored rectangle is compared
 * over the members it has on both sides), and nodes that moved on their own (not with their
 * Space, not the placed ones). `spaceId` is the destination; it and its ancestors grow, they are
 * not bystanders. Each entry's `from` is the position before the command, `to` the one after.
 */
export function pushedBystanders(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  spaceId: string | null,
  placedNodeIds: ReadonlySet<string>,
): PushedBystander[] {
  if (!spaceId) {
    return []
  }
  const branch = branchOf(after, spaceId)
  const beforeById = new Map(before.nodes.map(node => [node.id, node]))
  const rectBefore = new Map(before.spaces.map(space => [space.id, space.rect]))
  // Fast path: a push moves a node or a Space outside the grown branch; nothing did.
  if (
    after.nodes.every(
      node => placedNodeIds.has(node.id) || beforeById.get(node.id)?.position === node.position,
    ) &&
    after.spaces.every(space => branch.has(space.id) || rectBefore.get(space.id) === space.rect)
  ) {
    return []
  }
  const shownBefore = nodeNearSpaceRects(sharedMembership(before, after))
  const shownAfter = nodeNearSpaceRects(sharedMembership(after, before))
  const movedSpaces = new Set<string>()
  const pushed: PushedBystander[] = []
  for (const space of after.spaces) {
    const from = shownBefore.get(space.id)
    const to = shownAfter.get(space.id)
    if (branch.has(space.id) || !from || !to || (from.x === to.x && from.y === to.y)) {
      continue
    }
    movedSpaces.add(space.id)
    pushed.push({
      id: space.id,
      kind: 'space',
      title: space.name,
      from: { x: from.x, y: from.y },
      to: { x: to.x, y: to.y },
    })
  }
  const ownerAfter = new Map(
    after.spaces.flatMap(space => space.nodeIds.map(nodeId => [nodeId, space.id] as const)),
  )
  for (const node of after.nodes) {
    const previous = beforeById.get(node.id)
    const owner = ownerAfter.get(node.id)
    if (
      placedNodeIds.has(node.id) ||
      !previous ||
      (previous.position.x === node.position.x && previous.position.y === node.position.y) ||
      (owner && movedSpaces.has(owner))
    ) {
      continue
    }
    pushed.push({
      id: node.id,
      kind: 'node',
      title: node.title,
      from: { ...previous.position },
      to: { ...node.position },
    })
  }
  return pushed
}

const PLACEMENT_PROBE_ID = '\u0000placement-probe'

/**
 * Tier 2 of automatic placement in a Space: no slot within reach grows the Space clear of its
 * neighbours, so the node goes right beside the Space's existing content and the neighbours are
 * pushed. Candidates: beside `reference` (when given), then right of, below, left of and above
 * the Space's content (its members and child Spaces). Each is planned with the shared
 * expand-and-push-away; the cheapest wins: first a plan that leaves no new overlap or covered
 * node, then the fewest things pushed (Spaces and loose nodes, as `pushed` lists them), then the
 * least total distance pushed (sum of |dx| + |dy|), then candidate order.
 */
export function choosePushAwaySlot(options: {
  workspace: NodeControlWorkspace
  spaceId: string
  spaceRect: RectLike
  size: { width: number; height: number }
  reference?: NodeControlNode
  excludeNodeIds?: ReadonlySet<string>
}): { x: number; y: number } {
  const exclude = options.excludeNodeIds ?? new Set<string>()
  const base: NodeControlWorkspace = exclude.size
    ? {
        ...options.workspace,
        nodes: options.workspace.nodes.filter(node => !exclude.has(node.id)),
        spaces: options.workspace.spaces.map(space => ({
          ...space,
          nodeIds: space.nodeIds.filter(id => !exclude.has(id)),
        })),
      }
    : options.workspace
  const seedRects = nodeNearSpaceRects(base)
  const { size, spaceId } = options
  const content = subtreeContent(base, spaceId, seedRects)
  const box = content.length
    ? boundingBox(content)
    : {
        x: options.spaceRect.x + SPACE_NODE_PADDING,
        y: options.spaceRect.y + SPACE_NODE_PADDING,
        width: 0,
        height: 0,
      }
  const beside = (rect: RectLike) => [
    { x: rect.x + rect.width + SPACE_NODE_PADDING, y: rect.y },
    { x: rect.x, y: rect.y + rect.height + SPACE_NODE_PADDING },
    { x: rect.x - SPACE_NODE_PADDING - size.width, y: rect.y },
    { x: rect.x, y: rect.y - SPACE_NODE_PADDING - size.height },
  ]
  const reference =
    options.reference && !exclude.has(options.reference.id) ? options.reference : null
  const candidates = [
    ...(content.length ? [] : [{ x: box.x, y: box.y }]),
    ...(reference ? beside(rectOf(reference)) : []),
    ...beside(box),
  ].filter(point => !content.some(rect => intersects({ ...point, ...size }, inflate(rect))))
  let best: { point: { x: number; y: number }; cost: number[] } | null = null
  for (const point of candidates) {
    const cost = pushCost(base, spaceId, { ...point, ...size }, seedRects)
    if (!best || compareCost(cost, best.cost) < 0) {
      best = { point, cost }
    }
  }
  return best?.point ?? { x: box.x + box.width + SPACE_NODE_PADDING, y: box.y }
}

function pushCost(
  base: NodeControlWorkspace,
  spaceId: string,
  rect: RectLike,
  seedRects: ShownRects,
): number[] {
  const probe = {
    ...base.nodes[0],
    id: PLACEMENT_PROBE_ID,
    title: '',
    position: { x: rect.x, y: rect.y },
    width: rect.width,
    height: rect.height,
  } as NodeControlNode
  const placed: NodeControlWorkspace = {
    ...base,
    nodes: [...base.nodes, probe],
    spaces: base.spaces.map(space =>
      space.id === spaceId ? { ...space, nodeIds: [...space.nodeIds, probe.id] } : space,
    ),
  }
  const after = growSpaceAndPushAway(placed, spaceId, seedRects)
  const pushed = pushedBystanders(base, after, spaceId, new Set([probe.id]))
  const distance = pushed.reduce(
    (sum, item) => sum + Math.abs(item.to.x - item.from.x) + Math.abs(item.to.y - item.from.y),
    0,
  )
  return [growthIntrudes(base, after) ? 1 : 0, pushed.length, distance]
}

function compareCost(a: number[], b: number[]): number {
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) {
      return a[index] - b[index]
    }
  }
  return 0
}

/** Member nodes of the Space and its descendants, and its direct child Spaces' shown rects. */
function subtreeContent(
  workspace: NodeControlWorkspace,
  spaceId: string,
  shown: ShownRects,
): RectLike[] {
  const subtree = new Set<string>([spaceId])
  for (let grew = true; grew; ) {
    grew = false
    for (const space of workspace.spaces) {
      if (space.parentSpaceId && subtree.has(space.parentSpaceId) && !subtree.has(space.id)) {
        subtree.add(space.id)
        grew = true
      }
    }
  }
  const memberIds = new Set(
    workspace.spaces.filter(space => subtree.has(space.id)).flatMap(space => space.nodeIds),
  )
  return [
    ...workspace.nodes.filter(node => memberIds.has(node.id)).map(rectOf),
    ...workspace.spaces.flatMap(space =>
      space.parentSpaceId === spaceId && shown.get(space.id) ? [shown.get(space.id)!] : [],
    ),
  ]
}

function boundingBox(rects: RectLike[]): RectLike {
  const left = Math.min(...rects.map(rect => rect.x))
  const top = Math.min(...rects.map(rect => rect.y))
  const right = Math.max(...rects.map(rect => rect.x + rect.width))
  const bottom = Math.max(...rects.map(rect => rect.y + rect.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function intersects(a: RectLike, b: RectLike): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

function inflate(rect: RectLike): RectLike {
  const by = SPACE_NODE_PADDING - 1
  return {
    x: rect.x - by,
    y: rect.y - by,
    width: rect.width + 2 * by,
    height: rect.height + 2 * by,
  }
}
