import {
  collectArrangeSubtreeSpaceIds,
  createArrangeSpaceTree,
} from '../../domain/workspaceArrange/workspaceArrange.nesting'
import { getCollapsedNodeSize } from '../../domain/collapsedNodeGeometry'
import { makeRoomForChildSpace } from './childSpaceCreate'
import type { NodeControlWorkspace } from './nodeControlState'
import { findNewlyCoveredNodes, findShownSiblingOverlaps } from './nodeLayoutGuard'

/**
 * The workspace as it is drawn: a collapsed window measured as its card. Arrange keeps a
 * collapsed window's size for when it is expanded, so what it covers is judged on the card.
 */
export function toDrawnWorkspace(workspace: NodeControlWorkspace): NodeControlWorkspace {
  const collapsed = new Set(workspace.collapsedNodeIds ?? [])
  if (collapsed.size === 0) {
    return workspace
  }
  const card = getCollapsedNodeSize()
  return {
    ...workspace,
    nodes: workspace.nodes.map(node => (collapsed.has(node.id) ? { ...node, ...card } : node)),
  }
}

/** A Space newly drawn over a node it does not hold, or newly overlapping a sibling. */
export function drawsOverNeighbours(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
): boolean {
  const drawnBefore = toDrawnWorkspace(before)
  const drawnAfter = toDrawnWorkspace(after)
  return (
    findNewlyCoveredNodes(drawnBefore, drawnAfter).length > 0 ||
    findShownSiblingOverlaps(drawnBefore, drawnAfter).length > 0
  )
}

/**
 * Arranging a child Space fits it around its content, which can grow it over its parent's other
 * windows or child Spaces. As Create Child Space does, make room instead: push the parent's other
 * content aside and grow the parent and its ancestors (`makeRoomForChildSpace`). The arranged
 * child and its subtree keep the arranged rectangles. Returns null when the room cannot be made
 * without drawing a Space over something; the caller then keeps the Space's size.
 *
 * Worker-side, after the shared plan: the app's own Arrange keeps its behaviour (it shows the
 * result live and the person moves things), while a CLI write must not leave a Space drawn over a
 * node that is not its member, the rule every other CLI layout write follows.
 */
export function makeRoomForArrangedChildSpace(
  before: NodeControlWorkspace,
  arranged: NodeControlWorkspace,
  spaceId: string,
): NodeControlWorkspace | null {
  const space = arranged.spaces.find(candidate => candidate.id === spaceId)
  if (!space?.parentSpaceId || !drawsOverNeighbours(before, arranged)) {
    return arranged
  }
  const subtree = new Set(
    collectArrangeSubtreeSpaceIds(createArrangeSpaceTree(arranged.spaces), spaceId),
  )
  const roomy = makeRoomForChildSpace(before, arranged, spaceId, subtree)
  return drawsOverNeighbours(before, roomy) ? null : roomy
}
