import type {
  NormalizedPersistedAppStateContract,
  NormalizedPersistedNodeContract as PersistedTerminalNode,
  NormalizedPersistedSpaceContract as WorkspaceSpaceState,
  NormalizedPersistedWorkspaceContract as PersistedWorkspaceState,
} from '@shared/contracts/normalizedPersistedAppState'
import { isSpaceBoundaryEqual } from './spaceBoundaryEquality'
import { mergeSnapshotField } from './mergeSnapshotField'
import { canonicalContent, mergeValue } from './mergeValue'
import { mergePersistedNode } from './mergePersistedNode'
export { isPersistedAppState } from './persistedAppStateValidation'

type PersistedAppState<TSettings extends object> = NormalizedPersistedAppStateContract<TSettings>

/**
 * The first saved terminal display baseline wins (#911 I3): two clients that
 * capture a baseline from "none" at the same time must not keep re-asserting
 * their own value against each other. Once any client has saved a baseline,
 * a concurrent first capture does not replace it. A later deliberate
 * recalibration (the ancestor already has a baseline) still merges normally,
 * with the local value winning as before.
 */
function mergeTerminalDisplayReferenceFirstWins<TSettings extends object>(
  merged: TSettings,
  latest: TSettings,
  ancestor: TSettings | null,
): TSettings {
  const mergedReference = (merged as { terminalDisplayReference?: unknown })
    .terminalDisplayReference
  const latestReference = (latest as { terminalDisplayReference?: unknown })
    .terminalDisplayReference
  const ancestorReference = (ancestor as { terminalDisplayReference?: unknown } | null)
    ?.terminalDisplayReference
  if (
    (ancestorReference === null || ancestorReference === undefined) &&
    latestReference !== null &&
    latestReference !== undefined &&
    canonicalContent(mergedReference) !== canonicalContent(latestReference)
  ) {
    return { ...merged, terminalDisplayReference: latestReference }
  }
  return merged
}

// Preserve the former comparators' null/absent and trimmed task-link semantics.
function canonicalNode(node: PersistedTerminalNode): PersistedTerminalNode {
  return {
    ...node,
    workerBinding: node.workerBinding ?? null,
    sidebarSortOrder: node.sidebarSortOrder ?? undefined,
    task:
      node.kind === 'task' && node.task && 'requirement' in node.task
        ? {
            ...node.task,
            linkedAgentNodeId:
              'linkedAgentNodeId' in node.task && typeof node.task.linkedAgentNodeId === 'string'
                ? node.task.linkedAgentNodeId.trim() || null
                : null,
          }
        : node.task,
  }
}

function mergeNodes(
  baseNodes: PersistedTerminalNode[],
  localNodes: PersistedTerminalNode[],
  baseSnapshotNodes: PersistedTerminalNode[] | null,
  deletedNodeIds: Set<string>,
): PersistedTerminalNode[] {
  const localById = new Map(localNodes.map(node => [node.id, node] as const))
  const snapshotById = new Map((baseSnapshotNodes ?? []).map(node => [node.id, node] as const))
  const seen = new Set<string>()
  const merged: PersistedTerminalNode[] = []

  for (const baseNode of baseNodes) {
    if (deletedNodeIds.has(baseNode.id)) {
      seen.add(baseNode.id)
      continue
    }

    const localNode = localById.get(baseNode.id)
    if (!localNode) {
      merged.push(baseNode)
      seen.add(baseNode.id)
      continue
    }

    const snapshotNode = snapshotById.get(baseNode.id)
    merged.push(
      mergePersistedNode(
        canonicalNode(baseNode),
        canonicalNode(localNode),
        snapshotNode ? canonicalNode(snapshotNode) : null,
      ),
    )
    seen.add(baseNode.id)
  }

  for (const localNode of localNodes) {
    if (deletedNodeIds.has(localNode.id)) {
      continue
    }

    if (seen.has(localNode.id)) {
      continue
    }

    merged.push(localNode)
  }

  return merged
}

function canonicalSpace(space: WorkspaceSpaceState): WorkspaceSpaceState {
  return {
    ...space,
    boundary: space.boundary ?? null,
    parentSpaceId: space.parentSpaceId ?? null,
    sortOrder: space.sortOrder ?? 0,
    pinned: space.pinned === true,
  }
}

function mergeSpaces(options: {
  baseSpaces: WorkspaceSpaceState[]
  localSpaces: WorkspaceSpaceState[]
  baseSnapshotSpaces: WorkspaceSpaceState[] | null
  validNodeIds: Set<string>
}): WorkspaceSpaceState[] {
  const localSpaceById = new Map(options.localSpaces.map(space => [space.id, space] as const))
  const snapshotSpaceById = new Map(
    (options.baseSnapshotSpaces ?? []).map(space => [space.id, space] as const),
  )
  const baseSpaceIds = new Set(options.baseSpaces.map(space => space.id))
  const deletedSpaceIds = new Set<string>()

  if (options.baseSnapshotSpaces) {
    const localSpaceIds = new Set(options.localSpaces.map(space => space.id))
    for (const snapshotSpace of options.baseSnapshotSpaces) {
      if (!baseSpaceIds.has(snapshotSpace.id) || !localSpaceIds.has(snapshotSpace.id)) {
        deletedSpaceIds.add(snapshotSpace.id)
      }
    }
  }
  const assignmentByNodeId = new Map<string, string>()

  function isSpaceRectEqual(left: WorkspaceSpaceState['rect'], right: WorkspaceSpaceState['rect']) {
    if (left === right) {
      return true
    }
    if (!left || !right) {
      return false
    }
    return (
      left.x === right.x &&
      left.y === right.y &&
      left.width === right.width &&
      left.height === right.height
    )
  }

  for (const space of options.baseSpaces) {
    if (deletedSpaceIds.has(space.id)) {
      continue
    }
    for (const nodeId of space.nodeIds) {
      if (!options.validNodeIds.has(nodeId)) {
        continue
      }

      if (!assignmentByNodeId.has(nodeId)) {
        assignmentByNodeId.set(nodeId, space.id)
      }
    }
  }

  for (const space of options.localSpaces) {
    if (deletedSpaceIds.has(space.id)) {
      continue
    }
    for (const nodeId of space.nodeIds) {
      if (!options.validNodeIds.has(nodeId)) {
        continue
      }

      assignmentByNodeId.set(nodeId, space.id)
    }
  }

  if (options.baseSnapshotSpaces) {
    const assignments = (spaces: WorkspaceSpaceState[]) => {
      const result = new Map<string, string>()
      for (const space of spaces) {
        if (deletedSpaceIds.has(space.id)) {
          continue
        }
        for (const id of space.nodeIds) {
          result.set(id, space.id)
        }
      }
      return result
    }
    const latest = assignments(options.baseSpaces)
    const local = assignments(options.localSpaces)
    const ancestor = assignments(options.baseSnapshotSpaces)
    assignmentByNodeId.clear()
    for (const id of options.validNodeIds) {
      const spaceId = mergeValue(latest.get(id), local.get(id), ancestor.get(id))
      if (spaceId !== undefined) {
        assignmentByNodeId.set(id, spaceId)
      }
    }
  }

  const mergedSpaces: WorkspaceSpaceState[] = []

  for (const baseSpace of options.baseSpaces) {
    if (deletedSpaceIds.has(baseSpace.id)) {
      continue
    }
    const localSpace = localSpaceById.get(baseSpace.id) ?? null
    const snapshotSpace = snapshotSpaceById.get(baseSpace.id)

    const baseOrder = baseSpace.nodeIds.filter(
      nodeId => assignmentByNodeId.get(nodeId) === baseSpace.id && options.validNodeIds.has(nodeId),
    )
    const localOrder = localSpace
      ? localSpace.nodeIds.filter(
          nodeId =>
            assignmentByNodeId.get(nodeId) === baseSpace.id &&
            options.validNodeIds.has(nodeId) &&
            !baseOrder.includes(nodeId),
        )
      : []

    const nodeIds = [...new Set([...baseOrder, ...localOrder])]

    if (!localSpace) {
      mergedSpaces.push({ ...baseSpace, nodeIds })
      continue
    }

    const mergedSpace: WorkspaceSpaceState = {
      ...baseSpace,
      name: mergeSnapshotField(
        baseSpace.name,
        localSpace.name,
        snapshotSpace?.name,
        (left, right) => left === right,
      ),
      directoryPath: mergeSnapshotField(
        baseSpace.directoryPath,
        localSpace.directoryPath,
        snapshotSpace?.directoryPath,
        (left, right) => left === right,
      ),
      targetMountId: mergeSnapshotField(
        baseSpace.targetMountId,
        localSpace.targetMountId,
        snapshotSpace?.targetMountId,
        (left, right) => left === right,
      ),
      parentSpaceId: mergeSnapshotField(
        baseSpace.parentSpaceId ?? null,
        localSpace.parentSpaceId ?? null,
        snapshotSpace?.parentSpaceId,
        (left, right) => left === right,
      ),
      boundary: mergeSnapshotField(
        baseSpace.boundary ?? null,
        localSpace.boundary ?? null,
        snapshotSpace?.boundary,
        isSpaceBoundaryEqual,
      ),
      sortOrder: mergeSnapshotField(
        baseSpace.sortOrder ?? 0,
        localSpace.sortOrder ?? 0,
        snapshotSpace?.sortOrder,
        (left, right) => left === right,
      ),
      pinned: mergeSnapshotField(
        baseSpace.pinned === true,
        localSpace.pinned === true,
        snapshotSpace?.pinned,
        (left, right) => left === right,
      ),
      labelColor: mergeSnapshotField(
        baseSpace.labelColor,
        localSpace.labelColor,
        snapshotSpace?.labelColor,
        (left, right) => left === right,
      ),
      rect: mergeSnapshotField(
        baseSpace.rect,
        localSpace.rect,
        snapshotSpace?.rect,
        isSpaceRectEqual,
      ),
      nodeIds,
    }

    mergedSpaces.push(
      snapshotSpace
        ? {
            ...mergeValue(
              canonicalSpace(baseSpace),
              canonicalSpace(localSpace),
              canonicalSpace(snapshotSpace),
            ),
            nodeIds,
          }
        : mergedSpace,
    )
  }

  for (const localSpace of options.localSpaces) {
    if (deletedSpaceIds.has(localSpace.id)) {
      continue
    }
    if (baseSpaceIds.has(localSpace.id)) {
      continue
    }

    const nodeIds = [
      ...new Set(
        localSpace.nodeIds.filter(
          nodeId =>
            assignmentByNodeId.get(nodeId) === localSpace.id && options.validNodeIds.has(nodeId),
        ),
      ),
    ]

    mergedSpaces.push({ ...localSpace, nodeIds })
  }

  if (mergedSpaces.length === 0) {
    return mergedSpaces
  }

  const knownSpaceIds = new Set(mergedSpaces.map(space => space.id))
  const orphanNodeIds: string[] = []

  for (const [nodeId, spaceId] of assignmentByNodeId.entries()) {
    if (!knownSpaceIds.has(spaceId)) {
      orphanNodeIds.push(nodeId)
    }
  }

  if (orphanNodeIds.length === 0) {
    return mergedSpaces
  }

  const first = mergedSpaces[0]
  mergedSpaces[0] = {
    ...first,
    nodeIds: [...new Set([...first.nodeIds, ...orphanNodeIds])],
  }

  return mergedSpaces
}

function mergeWorkspaces(
  base: PersistedWorkspaceState,
  local: PersistedWorkspaceState,
  baseSnapshotWorkspace: PersistedWorkspaceState | null,
): PersistedWorkspaceState {
  const deletedNodeIds = new Set<string>()

  if (baseSnapshotWorkspace) {
    const snapshotNodeIds = new Set(baseSnapshotWorkspace.nodes.map(node => node.id))
    const baseNodeIds = new Set(base.nodes.map(node => node.id))
    const localNodeIds = new Set(local.nodes.map(node => node.id))

    for (const nodeId of snapshotNodeIds) {
      if (!baseNodeIds.has(nodeId) || !localNodeIds.has(nodeId)) {
        deletedNodeIds.add(nodeId)
      }
    }
  }

  const nodes = mergeNodes(
    base.nodes,
    local.nodes,
    baseSnapshotWorkspace?.nodes ?? null,
    deletedNodeIds,
  )
  const validNodeIds = new Set(nodes.map(node => node.id))

  return {
    ...(baseSnapshotWorkspace
      ? mergeValue(base, local, baseSnapshotWorkspace)
      : { ...base, ...local }),
    iconId: mergeSnapshotField(
      base.iconId ?? null,
      local.iconId ?? null,
      baseSnapshotWorkspace ? (baseSnapshotWorkspace.iconId ?? null) : undefined,
      (left, right) => left === right,
    ),
    nodes,
    spaces: mergeSpaces({
      baseSpaces: base.spaces,
      localSpaces: local.spaces,
      baseSnapshotSpaces: baseSnapshotWorkspace?.spaces ?? null,
      validNodeIds,
    }),
    viewport: base.viewport,
    isMinimapVisible: base.isMinimapVisible,
    activeSpaceId: base.activeSpaceId,
  }
}

export function mergePersistedAppStates<TSettings extends object>(
  base: PersistedAppState<TSettings>,
  local: PersistedAppState<TSettings>,
  baseSnapshot: PersistedAppState<TSettings> | null = null,
): PersistedAppState<TSettings> {
  const baseSnapshotWorkspaceById = new Map(
    (baseSnapshot?.workspaces ?? []).map(workspace => [workspace.id, workspace] as const),
  )
  const localWorkspaceById = new Map(
    local.workspaces.map(workspace => [workspace.id, workspace] as const),
  )
  const baseWorkspaceIds = new Set(base.workspaces.map(workspace => workspace.id))

  const deleted = new Set(
    (baseSnapshot?.workspaces ?? [])
      .filter(
        workspace => !baseWorkspaceIds.has(workspace.id) || !localWorkspaceById.has(workspace.id),
      )
      .map(workspace => workspace.id),
  )
  const mergedWorkspaces = base.workspaces
    .filter(workspace => !deleted.has(workspace.id))
    .map(workspace => {
      const localWorkspace = localWorkspaceById.get(workspace.id)
      return localWorkspace
        ? mergeWorkspaces(
            workspace,
            localWorkspace,
            baseSnapshotWorkspaceById.get(workspace.id) ?? null,
          )
        : workspace
    })

  for (const localWorkspace of local.workspaces) {
    if (baseWorkspaceIds.has(localWorkspace.id) || deleted.has(localWorkspace.id)) {
      continue
    }

    mergedWorkspaces.push(localWorkspace)
  }

  const merged = baseSnapshot ? mergeValue(base, local, baseSnapshot) : { ...base, ...local }
  return {
    ...merged,
    settings: baseSnapshot
      ? mergeTerminalDisplayReferenceFirstWins(
          merged.settings,
          base.settings,
          baseSnapshot.settings,
        )
      : merged.settings,
    // View state belongs to each client; retain the latest shared placeholder.
    activeWorkspaceId: base.activeWorkspaceId,
    workspaces: mergedWorkspaces,
  }
}
