import type { CreateChildSpaceInput, SpaceGrownRow } from '../../../../shared/contracts/dto'
import type { PushedBystander } from '../../../../shared/contracts/dto/workspaceBootstrap'
import { createAppError } from '../../../../shared/errors/appError'
import { createChildSpace, type CreateChildSpaceResult } from '../../../space/application'
import { expandSpaceToFitOwnedNodesAndPushAway } from '../../domain/spaceExpandPushAway'
import { pushExpandedSpacePeers } from '../../domain/spaceExpandPushAwayPeers'
import {
  buildDirectChildSpaceIdsByParentId,
  buildOwningSpaceIdByNodeId,
} from '../../domain/spaceTreeLayout'
import type { WorkspaceSpaceRect } from '../../domain/workspaceSpaceLayout'
import type { NodeControlSpace, NodeControlWorkspace } from './nodeControlState'
import { findNewlyCoveredNodes, findShownSiblingOverlaps } from './nodeLayoutGuard'
import { pushedBystanders } from './nodePlacementPushAway'
import { SPACE_NEAR_GAP } from './spaceCreateNear'
import { ancestorsGrown } from './spacePathFit'

export interface ChildSpaceCreatePlan<W extends NodeControlWorkspace> {
  ok: true
  /** The created child Space and the moved nodes, from the shared Create Child Space recipe. */
  created: Extract<CreateChildSpaceResult<W['spaces'][number]>, { ok: true }>
  /** The canvas after the create: siblings pushed aside, ancestors grown. */
  workspace: W
  pushed: PushedBystander[]
  ancestorsGrown: SpaceGrownRow[]
}

const sameRect = (a: WorkspaceSpaceRect | null, b: WorkspaceSpaceRect | null) =>
  a === b ||
  (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)

/**
 * `space create --in <parent>` on a Worker snapshot. The child Space is planned by the app's own
 * Create Child Space recipe (`createChildSpace`). Like Create Space on the root canvas, it then
 * must not be drawn over anything that is not its member: the parent's other nodes and child
 * Spaces in its way are pushed aside the shortest way, to the right preferred (the canvas's peer
 * push-away; a push keeps SPACE_NEAR_GAP from what pushed it), the parent and
 * its ancestors grow around what was pushed, and what their growth reaches is pushed aside in
 * turn (the canvas's expand-and-push-away). When nothing is in the way, the recipe's result is
 * kept as it is. Pure; throws `space_no_room` (nothing written) if the plan would still leave a
 * Space over a non-member or overlapping a sibling.
 */
export function planChildSpaceCreate<W extends NodeControlWorkspace>(options: {
  workspace: W
  input: CreateChildSpaceInput
  createId: () => string
  defaultName: (count: number) => string
}): ChildSpaceCreatePlan<W> | Exclude<CreateChildSpaceResult<NodeControlSpace>, { ok: true }> {
  const before = options.workspace
  const created = createChildSpace({
    spaces: before.spaces,
    workspacePath: before.path,
    nodeFrames: before.nodes.map(node => ({
      id: node.id,
      x: node.position.x,
      y: node.position.y,
      width: node.width,
      height: node.height,
    })),
    input: options.input,
    createId: options.createId,
    defaultName: options.defaultName,
  })
  if (!created.ok) {
    return created
  }
  const childId = created.childSpace.id
  const recipe: W = { ...before, spaces: created.nextSpaces }
  const workspace = makeRoomForChildSpace(before, recipe, childId)
  assertChildSpaceRoom(before, workspace, childId)
  return {
    ok: true,
    created,
    workspace,
    pushed: pushedBystanders(before, workspace, childId, new Set(created.movedNodeIds)),
    ancestorsGrown: ancestorsGrown(before, workspace, childId),
  }
}

/**
 * Makes room inside its parent for a child Space the recipe placed or grew: the parent's other
 * content is pushed aside, the parent and its ancestors grow, what their growth reaches is pushed.
 * Every Space and node keeps its own record type: only rectangles and positions change. The
 * Spaces in `recipeRectIds` (a new child, or an arranged child and its subtree) keep the recipe's
 * rectangle; every other Space starts from its rectangle before.
 */
export function makeRoomForChildSpace<W extends NodeControlWorkspace>(
  before: W,
  recipe: W,
  childId: string,
  recipeRectIds: ReadonlySet<string> = new Set([childId]),
): W {
  const child = recipe.spaces.find(space => space.id === childId)!
  const beforeRects = new Map(before.spaces.map(space => [space.id, space.rect]))
  // The ancestors start from their rectangles before the create: the push-away grows them.
  const spaceRectById = new Map(
    recipe.spaces.flatMap(space => {
      const rect =
        beforeRects.has(space.id) && !recipeRectIds.has(space.id)
          ? beforeRects.get(space.id)
          : space.rect
      return rect ? [[space.id, { ...rect }] as const] : []
    }),
  )
  const nodeRectById = new Map(
    recipe.nodes.map(node => [
      node.id,
      { ...node.position, width: node.width, height: node.height },
    ]),
  )
  const directChildSpaceIdsByParentId = buildDirectChildSpaceIdsByParentId(recipe.spaces)
  const owningSpaceIdByNodeId = buildOwningSpaceIdByNodeId(recipe.spaces)
  // Create Space pushes what is in the way aside, preferring the right (only a preference: the
  // shortest free way wins); inside the parent, the same push.
  pushExpandedSpacePeers({
    spaceId: childId,
    spaces: recipe.spaces,
    spaceRectById,
    nodeRectById,
    owningSpaceIdByNodeId,
    directChildSpaceIdsByParentId,
    changedSpaceIds: new Set(),
    directions: ['x+'],
    gap: SPACE_NEAR_GAP,
    clearance: SPACE_NEAR_GAP,
  })
  const pushedSomething =
    recipe.nodes.some(node => {
      const rect = nodeRectById.get(node.id)!
      return rect.x !== node.position.x || rect.y !== node.position.y
    }) || before.spaces.some(space => !sameRect(space.rect, spaceRectById.get(space.id) ?? null))
  if (
    !pushedSomething &&
    findShownSiblingOverlaps(before, recipe).length === 0 &&
    findNewlyCoveredNodes(before, recipe).length === 0 &&
    !recipeGrowthCrowdsPeers(before, recipe, recipeRectIds)
  ) {
    return recipe
  }
  const plan = expandSpaceToFitOwnedNodesAndPushAway({
    targetSpaceId: child.parentSpaceId!,
    spaces: recipe.spaces.map(space => ({ ...space, rect: spaceRectById.get(space.id) ?? null })),
    nodeRects: [...nodeRectById].map(([id, rect]) => ({ id, rect })),
    gap: SPACE_NEAR_GAP,
    clearance: SPACE_NEAR_GAP,
    minimumSize: { width: 0, height: 0 },
  })
  return {
    ...recipe,
    spaces: plan.spaces,
    nodes: recipe.nodes.map(node => {
      const rect = nodeRectById.get(node.id)!
      const position = plan.nodePositionById.get(node.id) ?? { x: rect.x, y: rect.y }
      return position.x === node.position.x && position.y === node.position.y
        ? node
        : { ...node, position }
    }),
  }
}

const separation = (a: WorkspaceSpaceRect, b: WorkspaceSpaceRect) =>
  Math.max(
    0,
    b.x - (a.x + a.width),
    a.x - (b.x + b.width),
    b.y - (a.y + a.height),
    a.y - (b.y + b.height),
  )

/**
 * Whether an ancestor the recipe grew (by its own child padding) came closer than SPACE_NEAR_GAP,
 * and closer than before, to a peer at its level: a sibling Space or a loose node of its parent.
 * Such growth must go through the push-away, which keeps the gap, like `space update --grow`.
 */
function recipeGrowthCrowdsPeers(
  before: NodeControlWorkspace,
  recipe: NodeControlWorkspace,
  recipeRectIds: ReadonlySet<string>,
): boolean {
  const owned = new Set(recipe.spaces.flatMap(space => space.nodeIds))
  return recipe.spaces.some(space => {
    const previous = before.spaces.find(candidate => candidate.id === space.id)?.rect
    if (!space.rect || !previous || recipeRectIds.has(space.id) || sameRect(previous, space.rect)) {
      return false
    }
    const parentId = space.parentSpaceId ?? null
    const parent = recipe.spaces.find(candidate => candidate.id === parentId)
    const peers = [
      ...recipe.spaces.filter(
        peer => peer.id !== space.id && (peer.parentSpaceId ?? null) === parentId,
      ),
      ...recipe.nodes
        .filter(node => (parent ? parent.nodeIds.includes(node.id) : !owned.has(node.id)))
        .map(node => ({
          id: node.id,
          rect: { ...node.position, width: node.width, height: node.height },
        })),
    ]
    return peers.some(
      peer =>
        !!peer.rect &&
        separation(space.rect!, peer.rect) <
          Math.min(SPACE_NEAR_GAP, separation(previous, peer.rect)),
    )
  })
}

/**
 * The runtime guard on whatever the planner returned: the child Space (and the ancestors it grew)
 * must not newly cover a node that is not its member, nor newly overlap a sibling Space. Never
 * waived: the canvas would show a node inside a Space it does not belong to.
 */
export function assertChildSpaceRoom(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  childId: string,
): void {
  const covered = findNewlyCoveredNodes(before, after)
  const overlaps = findShownSiblingOverlaps(before, after)
  if (covered.length === 0 && overlaps.length === 0) {
    return
  }
  const child = after.spaces.find(space => space.id === childId)!
  const parent = after.spaces.find(space => space.id === child.parentSpaceId)
  const what = covered.length
    ? `node ${JSON.stringify(after.nodes.find(node => node.id === covered[0].nodeId)?.title || covered[0].nodeId)}`
    : `Space ${JSON.stringify(
        after.spaces.find(
          space =>
            space.id ===
            (overlaps[0].spaceId === childId ? overlaps[0].otherSpaceId : overlaps[0].spaceId),
        )?.name ?? overlaps[0].otherSpaceId,
      )}`
  throw createAppError('layout.would_overlap', {
    debugMessage:
      `There is no room for Space ${JSON.stringify(child.name)} inside ${JSON.stringify(parent?.name ?? child.parentSpaceId)} ` +
      `without drawing it over ${what}, which is not its member. Nothing was changed.`,
    details: {
      reason: 'space_no_room',
      spaceId: child.parentSpaceId,
      nodeIds: [...new Set(covered.map(item => item.nodeId))],
      overlaps,
    },
  })
}
