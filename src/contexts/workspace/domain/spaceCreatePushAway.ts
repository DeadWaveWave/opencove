import { pushAwayLayout, type LayoutItem } from './spaceLayoutPushAway'
import type { WorkspaceSpaceRect } from './workspaceSpaceLayout'

export interface CreateSpacePushAwaySpace {
  id: string
  rect: WorkspaceSpaceRect | null
  nodeIds: readonly string[]
  parentSpaceId?: string | null
}

export interface CreateSpacePushAwayNode {
  id: string
  rect: WorkspaceSpaceRect
}

export interface CreateSpacePushAwayPlan {
  /** Every Space with a rectangle, after the push (unchanged ones included). */
  spaceRects: Map<string, WorkspaceSpaceRect>
  /** Every node the layout saw, after the push (unchanged ones included). */
  nodePositions: Map<string, { x: number; y: number }>
}

/**
 * Create Space's layout step, shared by the canvas and the Worker: the new Space is pinned where
 * it was drawn; every other Space (with its members) and every loose node it covers is pushed
 * out of its way, to the right first. `spaces` already includes the new Space with its members.
 * A Space moves as a subtree: its descendant Spaces and their members travel with its top-level
 * ancestor, so a push never takes a child Space out of its parent.
 */
export function planCreateSpacePushAway(options: {
  spaces: readonly CreateSpacePushAwaySpace[]
  nodes: readonly CreateSpacePushAwayNode[]
  newSpaceId: string
}): CreateSpacePushAwayPlan {
  const nodeById = new Map(options.nodes.map(node => [node.id, node]))
  const ownedNodeIds = new Set(options.spaces.flatMap(space => space.nodeIds))
  const groupOf = topLevelSpaceResolver(options.spaces)
  const newGroupId = groupOf(options.newSpaceId)
  const items: LayoutItem[] = []
  for (const space of options.spaces) {
    if (!space.rect) {
      continue
    }
    const groupId = groupOf(space.id)
    items.push({ id: space.id, kind: 'space', groupId, rect: { ...space.rect } })
    for (const nodeId of space.nodeIds) {
      const node = nodeById.get(nodeId)
      if (node) {
        items.push({ id: node.id, kind: 'node', groupId, rect: { ...node.rect } })
      }
    }
  }
  for (const node of options.nodes) {
    if (!ownedNodeIds.has(node.id)) {
      items.push({ id: node.id, kind: 'node', groupId: node.id, rect: { ...node.rect } })
    }
  }
  const pushed = pushAwayLayout({
    items,
    pinnedGroupIds: [newGroupId],
    sourceGroupIds: [newGroupId],
    directions: ['x+'],
    gap: 0,
  })
  return {
    spaceRects: new Map(
      pushed.filter(item => item.kind === 'space').map(item => [item.id, item.rect]),
    ),
    nodePositions: new Map(
      pushed
        .filter(item => item.kind === 'node')
        .map(item => [item.id, { x: item.rect.x, y: item.rect.y }]),
    ),
  }
}

/** Maps a Space to its top-level ancestor (itself when it has no known parent; cycles stop). */
function topLevelSpaceResolver(
  spaces: readonly CreateSpacePushAwaySpace[],
): (spaceId: string) => string {
  const parentById = new Map(spaces.map(space => [space.id, space.parentSpaceId ?? null]))
  return spaceId => {
    let current = spaceId
    const seen = new Set<string>([current])
    for (;;) {
      const parent = parentById.get(current)
      if (!parent || !parentById.has(parent) || seen.has(parent)) {
        return current
      }
      seen.add(parent)
      current = parent
    }
  }
}
