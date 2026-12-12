import type { NodeControlWorkspace } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'

type Rect = { x: number; y: number; width: number; height: number }

/** The free distance between two rectangles: 0 when they touch or overlap. */
export const separation = (a: Rect, b: Rect): number =>
  Math.max(
    0,
    b.x - (a.x + a.width),
    a.x - (b.x + b.width),
    b.y - (a.y + a.height),
    a.y - (b.y + b.height),
  )

/**
 * The peers of Space `spaceId` at its level in `w`: its sibling Spaces and the loose nodes of its
 * parent (the root's loose nodes for a top-level Space), with their rectangles.
 */
function peersOf(w: NodeControlWorkspace, spaceId: string): Map<string, Rect> {
  const space = w.spaces.find(candidate => candidate.id === spaceId)!
  const parentId = space.parentSpaceId ?? null
  const owned = new Set(w.spaces.flatMap(candidate => candidate.nodeIds))
  const peers = new Map<string, Rect>()
  for (const sibling of w.spaces) {
    if (sibling.id !== spaceId && (sibling.parentSpaceId ?? null) === parentId && sibling.rect) {
      peers.set(`space:${sibling.id}`, sibling.rect)
    }
  }
  const parent = parentId ? w.spaces.find(candidate => candidate.id === parentId)! : null
  for (const node of w.nodes) {
    const loose = parent ? parent.nodeIds.includes(node.id) : !owned.has(node.id)
    if (loose) {
      peers.set(`node:${node.id}`, { ...node.position, width: node.width, height: node.height })
    }
  }
  return peers
}

/**
 * Pairs where a grown or new Space came closer to a peer at its level than SPACE_NEAR_GAP (24)
 * and closer than it was before: the rule `space update --grow` keeps, which a create or arrange
 * that grows Spaces must keep too.
 */
export function crowdedPeers(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  spaceIds: Iterable<string>,
  gap = 24,
): string[] {
  const crowded: string[] = []
  for (const spaceId of spaceIds) {
    const rect = after.spaces.find(space => space.id === spaceId)!.rect!
    const previous = before.spaces.find(space => space.id === spaceId)?.rect ?? null
    const peersBefore = previous ? peersOf(before, spaceId) : new Map<string, Rect>()
    for (const [peerId, peerRect] of peersOf(after, spaceId)) {
      const was =
        previous && peersBefore.has(peerId)
          ? separation(previous, peersBefore.get(peerId)!)
          : Number.POSITIVE_INFINITY
      const now = separation(rect, peerRect)
      if (now < Math.min(gap, was)) {
        crowded.push(`${spaceId}~${peerId}: ${now}`)
      }
    }
  }
  return crowded
}
