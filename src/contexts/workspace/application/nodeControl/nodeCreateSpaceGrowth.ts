import type { RectLike } from '../../../space/application/spaceContainment'
import {
  expandRectToContain,
  growSpaceAncestors,
} from '../../../space/application/spaceGeometryGrowth'
import { computeSpaceRectFromNodes, SPACE_NODE_PADDING } from '../../domain/workspaceSpaceLayout'
import type { NodeControlWorkspace } from './nodeControlState'
import type { nodeNearSpaceRects } from './nodeNearSpaceRects'

/** One pure growth plan for candidate ranking and node creation/update CAS commits. */
export function growNodeCreationSpaces(
  workspace: NodeControlWorkspace,
  spaceId: string,
  nodeRect: RectLike,
  effectiveRects?: ReturnType<typeof nodeNearSpaceRects> | null,
) {
  const branch = new Set<string>()
  let current: string | null = effectiveRects ? spaceId : null
  while (current && !branch.has(current)) {
    branch.add(current)
    current = workspace.spaces.find(space => space.id === current)?.parentSpaceId ?? null
  }
  const spaces = workspace.spaces.map(original => {
    const space =
      effectiveRects && branch.has(original.id) && !original.rect
        ? { ...original, rect: effectiveRects.get(original.id) ?? null }
        : original
    if (space.id !== spaceId) {
      return space
    }
    return {
      ...space,
      rect: space.rect
        ? expandRectToContain(space.rect, nodeRect, SPACE_NODE_PADDING)
        : computeSpaceRectFromNodes([nodeRect]),
    }
  })
  return growSpaceAncestors(spaces, spaceId, SPACE_NODE_PADDING)
}

function intersects(a: RectLike, b: RectLike): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

/**
 * Ranks a candidate rectangle for a node placed automatically in `spaceId` by the growth it
 * forces: 0 = no Space changes shape, 1 = safe growth, 2 = some grown Space (the target or an
 * ancestor) newly intersects a Space outside its own branch, or newly covers a node outside its
 * subtree (not a member of it or of a Space inside it): a parent's own member beside a child, a
 * sibling's member, or a node on the root canvas. "Newly" applies to misplacement too: a node an
 * ancestor's frame already covers without owning it is already shown inside a Space it does not
 * belong to, so growing over it adds no new wrong containment and does not count.
 * Placement prefers tier 0/1 slots within its scan radius; when it finds none it places the node
 * beside the Space's content and pushes the neighbours aside (`nodePlacementPushAway.ts`).
 * `excludeNodeIds` are nodes being relocated: they never block.
 */
export function spaceGrowthRanker(
  workspace: NodeControlWorkspace,
  spaceId: string,
  effectiveRects: ReturnType<typeof nodeNearSpaceRects>,
  excludeNodeIds?: ReadonlySet<string>,
) {
  const byId = new Map(workspace.spaces.map(space => [space.id, space]))
  const ancestors = new Map<string, Set<string>>()
  for (const space of workspace.spaces) {
    const ids = new Set<string>([space.id])
    let current = space.parentSpaceId
    while (current && !ids.has(current)) {
      ids.add(current)
      current = byId.get(current)?.parentSpaceId
    }
    ancestors.set(space.id, ids)
  }
  // Node ids owned by each Space's subtree (its members and its descendants' members).
  const subtreeNodes = new Map<string, Set<string>>(
    workspace.spaces.map(space => [space.id, new Set()]),
  )
  for (const space of workspace.spaces) {
    for (const ownerId of ancestors.get(space.id)!) {
      space.nodeIds.forEach(nodeId => subtreeNodes.get(ownerId)?.add(nodeId))
    }
  }
  const nodes = workspace.nodes
    .filter(node => !excludeNodeIds?.has(node.id))
    .map(node => ({
      id: node.id,
      rect: { ...node.position, width: node.width, height: node.height },
    }))
  const rectBefore = (id: string) => byId.get(id)?.rect ?? effectiveRects.get(id)
  /** Already shown inside an ancestor of `grownId` that does not own it. */
  const alreadyMisplaced = (grownId: string, node: (typeof nodes)[number]) =>
    [...ancestors.get(grownId)!].some(ancestorId => {
      const frame = ancestorId === grownId ? null : rectBefore(ancestorId)
      return !!frame && intersects(frame, node.rect) && !subtreeNodes.get(ancestorId)!.has(node.id)
    })
  const newlyCovers = (before: RectLike | null | undefined, after: RectLike, rect: RectLike) =>
    intersects(after, rect) && !(before && intersects(before, rect))
  return (rect: RectLike): number => {
    const grown = growNodeCreationSpaces(workspace, spaceId, rect, effectiveRects)
    let changed = false
    for (const space of grown) {
      // Materializing derived bounds is not geometric expansion.
      const before = byId.get(space.id)!.rect ?? effectiveRects.get(space.id),
        after = space.rect
      if (
        !after ||
        (before &&
          before.x === after.x &&
          before.y === after.y &&
          before.width === after.width &&
          before.height === after.height)
      ) {
        continue
      }
      changed = true
      for (const other of workspace.spaces) {
        if (ancestors.get(space.id)!.has(other.id) || ancestors.get(other.id)!.has(space.id)) {
          continue
        }
        const obstacle = effectiveRects.get(other.id)
        if (obstacle && newlyCovers(before, after, obstacle)) {
          return 2
        }
      }
      const owned = subtreeNodes.get(space.id)!
      if (
        nodes.some(
          node =>
            !owned.has(node.id) &&
            newlyCovers(before, after, node.rect) &&
            !alreadyMisplaced(space.id, node),
        )
      ) {
        return 2
      }
    }
    return changed ? 1 : 0
  }
}
