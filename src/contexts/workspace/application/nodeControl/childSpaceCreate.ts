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

export interface ChildSpaceCreatePlan<W extends NodeControlWorkspace> {
  ok: true
  /** The created child Space and the moved nodes, from the shared Create Child Space recipe. */
  created: Extract<CreateChildSpaceResult<W['spaces'][number]>, { ok: true }>
  /** The canvas after the create: siblings pushed aside, ancestors grown. */
  workspace: W
  pushed: PushedBystander[]
  grown: SpaceGrownRow[]
}

const sameRect = (a: WorkspaceSpaceRect | null, b: WorkspaceSpaceRect | null) =>
  a === b ||
  (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)

/**
 * `space create --in <parent>` on a Worker snapshot. The child Space is planned by the app's own
 * Create Child Space recipe (`createChildSpace`). Like Create Space on the root canvas, it then
 * must not be drawn over anything that is not its member: the parent's other nodes and child
 * Spaces in its way are pushed aside to the right (the canvas's peer push-away), the parent and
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
  const workspace = makeRoom(before, recipe, childId)
  assertChildSpaceRoom(before, workspace, childId)
  const beforeRects = new Map(before.spaces.map(space => [space.id, space.rect]))
  // Grown, not merely pushed: a pushed Space keeps its size.
  const grown = workspace.spaces.flatMap(space => {
    const from = beforeRects.get(space.id) ?? null
    return from &&
      space.rect &&
      (from.width !== space.rect.width || from.height !== space.rect.height)
      ? [{ id: space.id, name: space.name, from, to: space.rect }]
      : []
  })
  return {
    ok: true,
    created,
    workspace,
    pushed: pushedBystanders(before, workspace, childId, new Set(created.movedNodeIds)),
    grown,
  }
}

/** Every Space and node keeps its own record type: only rectangles and positions change. */
function makeRoom<W extends NodeControlWorkspace>(before: W, recipe: W, childId: string): W {
  const child = recipe.spaces.find(space => space.id === childId)!
  const beforeRects = new Map(before.spaces.map(space => [space.id, space.rect]))
  // The ancestors start from their rectangles before the create: the push-away grows them.
  const spaceRectById = new Map(
    recipe.spaces.flatMap(space => {
      const rect = beforeRects.has(space.id) ? beforeRects.get(space.id) : space.rect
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
  // Create Space pushes what is in the way to the right; inside the parent, the same push.
  pushExpandedSpacePeers({
    spaceId: childId,
    spaces: recipe.spaces,
    spaceRectById,
    nodeRectById,
    owningSpaceIdByNodeId,
    directChildSpaceIdsByParentId,
    changedSpaceIds: new Set(),
    directions: ['x+'],
    gap: 0,
  })
  const pushedSomething =
    recipe.nodes.some(node => {
      const rect = nodeRectById.get(node.id)!
      return rect.x !== node.position.x || rect.y !== node.position.y
    }) || before.spaces.some(space => !sameRect(space.rect, spaceRectById.get(space.id) ?? null))
  if (
    !pushedSomething &&
    findShownSiblingOverlaps(before, recipe).length === 0 &&
    findNewlyCoveredNodes(before, recipe).length === 0
  ) {
    return recipe
  }
  const plan = expandSpaceToFitOwnedNodesAndPushAway({
    targetSpaceId: child.parentSpaceId!,
    spaces: recipe.spaces.map(space => ({ ...space, rect: spaceRectById.get(space.id) ?? null })),
    nodeRects: [...nodeRectById].map(([id, rect]) => ({ id, rect })),
    gap: 0,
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
