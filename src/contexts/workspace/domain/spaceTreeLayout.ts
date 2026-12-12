import type { WorkspaceSpaceRect } from './workspaceSpaceLayout'

/** The part of a Space that tree layout reads: identity, parent, members and rectangle. */
export interface SpaceTreeSpace {
  id: string
  parentSpaceId?: string | null
  nodeIds: readonly string[]
  rect: WorkspaceSpaceRect | null
}

export function buildSpaceById<S extends SpaceTreeSpace>(spaces: readonly S[]): Map<string, S> {
  return new Map(spaces.map(space => [space.id, space]))
}

export function buildDirectChildSpaceIdsByParentId(
  spaces: readonly SpaceTreeSpace[],
): Map<string, string[]> {
  const childIdsByParentId = new Map<string, string[]>()

  for (const space of spaces) {
    const parentSpaceId = space.parentSpaceId ?? null
    if (!parentSpaceId) {
      continue
    }

    const childIds = childIdsByParentId.get(parentSpaceId)
    if (childIds) {
      childIds.push(space.id)
      continue
    }

    childIdsByParentId.set(parentSpaceId, [space.id])
  }

  return childIdsByParentId
}

export function buildOwningSpaceIdByNodeId(spaces: readonly SpaceTreeSpace[]): Map<string, string> {
  const owningSpaceIdByNodeId = new Map<string, string>()

  for (const space of spaces) {
    for (const nodeId of space.nodeIds) {
      owningSpaceIdByNodeId.set(nodeId, space.id)
    }
  }

  return owningSpaceIdByNodeId
}

export function resolveSpaceRootId(
  spaceId: string,
  spaceById: ReadonlyMap<string, SpaceTreeSpace>,
): string {
  let currentId = spaceId
  const visited = new Set<string>()

  while (!visited.has(currentId)) {
    visited.add(currentId)

    const parentSpaceId = spaceById.get(currentId)?.parentSpaceId ?? null
    if (!parentSpaceId || !spaceById.has(parentSpaceId)) {
      return currentId
    }

    currentId = parentSpaceId
  }

  return spaceId
}

export function resolveAncestorSpaceIds(
  spaceId: string,
  spaceById: ReadonlyMap<string, SpaceTreeSpace>,
): string[] {
  const spaceIds: string[] = []
  let currentId: string | null = spaceId
  const visited = new Set<string>()

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId)

    const space = spaceById.get(currentId)
    if (!space) {
      break
    }

    spaceIds.push(currentId)
    currentId = space.parentSpaceId ?? null
  }

  return spaceIds
}

export function buildSpaceTreeGroupIdResolver(
  spaces: readonly SpaceTreeSpace[],
): (spaceId: string) => string {
  const spaceById = buildSpaceById(spaces)
  const groupIdBySpaceId = new Map<string, string>()

  return (spaceId: string): string => {
    const existing = groupIdBySpaceId.get(spaceId)
    if (existing) {
      return existing
    }

    const groupId = `space:${resolveSpaceRootId(spaceId, spaceById)}`
    groupIdBySpaceId.set(spaceId, groupId)
    return groupId
  }
}
