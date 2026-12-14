import type { Rect } from './workspaceArrange.flowPacking'
import type { WorkspaceArrangeNode, WorkspaceArrangeSpace } from './workspaceArrange.shared'

/**
 * How Spaces nest, as the arrange reads it. A Space whose `parentSpaceId` names no listed Space
 * (or whose parent chain loops) is a root Space. A Space's `nodeIds` lists its direct members
 * only; the members of a child Space are listed by the child.
 */
export interface WorkspaceArrangeSpaceTree<S extends WorkspaceArrangeSpace> {
  parentIdById: Map<string, string | null>
  childrenById: Map<string, S[]>
  depthById: Map<string, number>
  hasNesting: boolean
}

export function createArrangeSpaceTree<S extends WorkspaceArrangeSpace>(
  spaces: S[],
): WorkspaceArrangeSpaceTree<S> {
  const byId = new Map(spaces.map(space => [space.id, space]))
  const parentIdById = new Map<string, string | null>()
  const depthById = new Map<string, number>()

  for (const space of spaces) {
    const chain: string[] = []
    const seen = new Set<string>([space.id])
    let parentId = space.parentSpaceId ?? null
    let isRooted = true
    while (parentId !== null) {
      const parent = byId.get(parentId)
      if (!parent) {
        break
      }
      if (seen.has(parentId)) {
        isRooted = false
        break
      }
      seen.add(parentId)
      chain.push(parentId)
      parentId = parent.parentSpaceId ?? null
    }
    const ownParentId = space.parentSpaceId ?? null
    const resolvedParentId = isRooted && ownParentId && byId.has(ownParentId) ? ownParentId : null
    parentIdById.set(space.id, resolvedParentId)
    depthById.set(space.id, resolvedParentId === null ? 0 : chain.length)
  }

  const childrenById = new Map<string, S[]>()
  for (const space of spaces) {
    const parentId = parentIdById.get(space.id) ?? null
    if (parentId !== null) {
      childrenById.set(parentId, [...(childrenById.get(parentId) ?? []), space])
    }
  }

  return { parentIdById, childrenById, depthById, hasNesting: childrenById.size > 0 }
}

/** The Space itself and every Space nested under it, at any depth. */
export function collectArrangeSubtreeSpaceIds<S extends WorkspaceArrangeSpace>(
  tree: WorkspaceArrangeSpaceTree<S>,
  spaceId: string,
): string[] {
  const ids: string[] = []
  const pending = [spaceId]
  while (pending.length > 0) {
    const id = pending.pop()!
    if (ids.includes(id)) {
      continue
    }
    ids.push(id)
    pending.push(...(tree.childrenById.get(id) ?? []).map(child => child.id))
  }
  return ids
}

export function resolveArrangeRootSpaceId<S extends WorkspaceArrangeSpace>(
  tree: WorkspaceArrangeSpaceTree<S>,
  spaceId: string,
): string {
  let current = spaceId
  let parentId = tree.parentIdById.get(current) ?? null
  while (parentId !== null) {
    current = parentId
    parentId = tree.parentIdById.get(current) ?? null
  }
  return current
}

export interface ArrangeDelta {
  dx: number
  dy: number
}

/**
 * Moves each listed Space, every Space nested under it and all their members by the Space's
 * delta: a child Space is a rigid block. Nodes in `skipNodeIds` were placed by the caller.
 */
export function translateArrangeSubtrees<
  N extends WorkspaceArrangeNode,
  S extends WorkspaceArrangeSpace,
>({
  nodes,
  spaces,
  tree,
  deltaBySpaceId,
  skipNodeIds,
}: {
  nodes: N[]
  spaces: S[]
  tree: WorkspaceArrangeSpaceTree<S>
  deltaBySpaceId: Map<string, ArrangeDelta>
  skipNodeIds?: Set<string>
}): { nodes: N[]; spaces: S[]; didChange: boolean } {
  const spaceDelta = new Map<string, ArrangeDelta>()
  for (const [spaceId, delta] of deltaBySpaceId) {
    if (delta.dx === 0 && delta.dy === 0) {
      continue
    }
    for (const id of collectArrangeSubtreeSpaceIds(tree, spaceId)) {
      spaceDelta.set(id, delta)
    }
  }
  if (spaceDelta.size === 0) {
    return { nodes, spaces, didChange: false }
  }

  const nodeDelta = new Map<string, ArrangeDelta>()
  for (const space of spaces) {
    const delta = spaceDelta.get(space.id)
    for (const nodeId of delta ? space.nodeIds : []) {
      if (!nodeDelta.has(nodeId) && !skipNodeIds?.has(nodeId)) {
        nodeDelta.set(nodeId, delta!)
      }
    }
  }

  return {
    nodes: nodes.map(node => {
      const delta = nodeDelta.get(node.id)
      return delta
        ? { ...node, position: { x: node.position.x + delta.dx, y: node.position.y + delta.dy } }
        : node
    }),
    spaces: spaces.map(space => {
      const delta = spaceDelta.get(space.id)
      return delta && space.rect
        ? {
            ...space,
            rect: { ...space.rect, x: space.rect.x + delta.dx, y: space.rect.y + delta.dy },
          }
        : space
    }),
    didChange: true,
  }
}

function expandRectToContain(current: Rect, content: Rect, padding: number): Rect {
  const left = Math.min(current.x, content.x - padding)
  const top = Math.min(current.y, content.y - padding)
  const right = Math.max(current.x + current.width, content.x + content.width + padding)
  const bottom = Math.max(current.y + current.height, content.y + content.height + padding)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** Grows each ancestor of a Space just enough to hold it again; never moves or shrinks one. */
export function growArrangeAncestors<S extends WorkspaceArrangeSpace>({
  spaces,
  tree,
  spaceId,
  padding,
}: {
  spaces: S[]
  tree: WorkspaceArrangeSpaceTree<S>
  spaceId: string
  padding: number
}): S[] {
  const byId = new Map(spaces.map(space => [space.id, space]))
  let changed = false
  let child = byId.get(spaceId)
  let parentId = tree.parentIdById.get(spaceId) ?? null
  while (child?.rect && parentId !== null) {
    const parent = byId.get(parentId)
    if (!parent?.rect) {
      break
    }
    const grown = expandRectToContain(parent.rect, child.rect, padding)
    if (
      grown.x !== parent.rect.x ||
      grown.y !== parent.rect.y ||
      grown.width !== parent.rect.width ||
      grown.height !== parent.rect.height
    ) {
      changed = true
      byId.set(parent.id, { ...parent, rect: grown })
    }
    child = byId.get(parent.id)
    parentId = tree.parentIdById.get(parent.id) ?? null
  }
  return changed ? spaces.map(space => byId.get(space.id)!) : spaces
}

export type ArrangeContainmentViolation =
  | { kind: 'space_outside_parent'; spaceId: string; containerId: string }
  | { kind: 'node_outside_space'; nodeId: string; containerId: string }

function isInside(rect: Rect, container: Rect, padding: number): boolean {
  return (
    rect.x >= container.x + padding &&
    rect.y >= container.y + padding &&
    rect.x + rect.width <= container.x + container.width - padding &&
    rect.y + rect.height <= container.y + container.height - padding
  )
}

/**
 * Every child Space whose rect leaves its parent's, and every member whose frame leaves its
 * Space's (the first Space listing a node owns it), shrunk by `padding` on each side.
 */
export function findArrangeContainmentViolations({
  spaces,
  nodes,
  padding,
}: {
  spaces: WorkspaceArrangeSpace[]
  nodes: WorkspaceArrangeNode[]
  padding: number
}): ArrangeContainmentViolation[] {
  const tree = createArrangeSpaceTree(spaces)
  const spaceById = new Map(spaces.map(space => [space.id, space]))
  const violations: ArrangeContainmentViolation[] = []

  for (const space of spaces) {
    const parentId = tree.parentIdById.get(space.id) ?? null
    const parentRect = parentId === null ? null : (spaceById.get(parentId)?.rect ?? null)
    if (
      parentId !== null &&
      parentRect &&
      space.rect &&
      !isInside(space.rect, parentRect, padding)
    ) {
      violations.push({ kind: 'space_outside_parent', spaceId: space.id, containerId: parentId })
    }
  }

  const ownerById = new Map<string, WorkspaceArrangeSpace>()
  for (const space of spaces) {
    for (const nodeId of space.nodeIds) {
      if (!ownerById.has(nodeId)) {
        ownerById.set(nodeId, space)
      }
    }
  }
  for (const node of nodes) {
    const owner = ownerById.get(node.id)
    const frame = {
      x: node.position.x,
      y: node.position.y,
      width: node.data.width,
      height: node.data.height,
    }
    if (owner?.rect && !isInside(frame, owner.rect, padding)) {
      violations.push({ kind: 'node_outside_space', nodeId: node.id, containerId: owner.id })
    }
  }

  return violations
}
