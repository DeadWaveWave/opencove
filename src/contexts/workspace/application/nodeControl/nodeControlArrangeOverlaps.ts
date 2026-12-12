import type { CanvasArrangeOverlap } from '../../../../shared/contracts/dto/canvasArrange'
import type { NodeControlWorkspace } from './nodeControlState'
import {
  findNewlyCoveredNodes,
  findShownSiblingOverlaps,
  SPACE_COVERS_NODE_WARNING,
  SPACE_OVERLAP_WARNING,
  type NodeLayoutWarning,
} from './nodeLayoutGuard'

/**
 * What an arrange newly makes a grown Space overlap: a sibling Space, or a node that is not its
 * member. The app's Arrange allows both, so they are reported, as automatic placement reports
 * them, and never refused. Overlaps the canvas already had and that did not grow are not listed.
 */
export function findArrangeOverlaps(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
): { overlaps: CanvasArrangeOverlap[]; warnings: NodeLayoutWarning[] } {
  const spaceById = new Map(after.spaces.map(space => [space.id, space]))
  const nodeById = new Map(after.nodes.map(node => [node.id, node]))
  const rectBefore = new Map(before.spaces.map(space => [space.id, space.rect]))
  const grew = (spaceId: string) => {
    const was = rectBefore.get(spaceId)
    const now = spaceById.get(spaceId)?.rect
    return !was || !now || was.width !== now.width || was.height !== now.height
  }
  const named = (spaceId: string) => ({
    spaceId,
    spaceName: spaceById.get(spaceId)?.name || spaceId,
  })

  const spacePairs = findShownSiblingOverlaps(before, after).map(pair =>
    // Name the Space the arrange grew first; the other is what it now overlaps.
    grew(pair.otherSpaceId) && !grew(pair.spaceId)
      ? { spaceId: pair.otherSpaceId, otherSpaceId: pair.spaceId }
      : pair,
  )
  const covered = findNewlyCoveredNodes(before, after)
  const overlaps: CanvasArrangeOverlap[] = [
    ...spacePairs.map(pair => ({
      ...named(pair.spaceId),
      parentSpaceId: spaceById.get(pair.spaceId)?.parentSpaceId ?? null,
      with: {
        kind: 'space' as const,
        id: pair.otherSpaceId,
        name: spaceById.get(pair.otherSpaceId)?.name || pair.otherSpaceId,
      },
    })),
    ...covered.map(item => {
      const node = nodeById.get(item.nodeId)
      return {
        ...named(item.spaceId),
        // The node's own container: arranging it packs the grown Space and the node apart.
        parentSpaceId: after.spaces.find(space => space.nodeIds.includes(item.nodeId))?.id ?? null,
        with: {
          kind: 'node' as const,
          id: item.nodeId,
          name: node?.title || item.nodeId,
          nodeKind: node?.kind ?? 'node',
        },
      }
    }),
  ]
  return {
    overlaps,
    warnings: [
      ...(spacePairs.length ? [SPACE_OVERLAP_WARNING] : []),
      ...(covered.length ? [SPACE_COVERS_NODE_WARNING] : []),
    ],
  }
}
