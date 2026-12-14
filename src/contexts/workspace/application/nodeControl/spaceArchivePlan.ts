import type { GitWorktreeInfo } from '../../../../shared/contracts/dto'
import type { NormalizedPersistedSpaceArchiveRecord } from '../../../../shared/contracts/normalizedPersistedAppState'
import { createAppError } from '../../../../shared/errors/appError'
import { resolveSpaceArchiveScope, type SpaceWorktreeBinding } from '../../../space/application'
import { removeNodeWithRelations } from './nodeControlDelete'
import type { NodeControlNode, NodeControlSpace, NodeControlWorkspace } from './nodeControlState'
import { MAX_SPACE_ARCHIVE_RECORDS } from './spaceArchiveRecord'

export interface WorkerSpaceArchiveScope {
  target: NodeControlSpace
  /** Target first, then its descendants in document order (the GUI record order). */
  spaces: NodeControlSpace[]
  archivedSpaceIds: Set<string>
  /** Existing nodes owned by Spaces in scope, in record order. */
  nodes: NodeControlNode[]
  worktrees: SpaceWorktreeBinding<NodeControlSpace>[]
}

/** The shared archive planner (`resolveSpaceArchiveScope`) applied to the persisted document. */
export function resolveWorkerSpaceArchiveScope(
  workspace: NodeControlWorkspace,
  spaceId: string,
  worktrees: GitWorktreeInfo[],
): WorkerSpaceArchiveScope {
  const scope = resolveSpaceArchiveScope({
    targetSpace: workspace.spaces.find(space => space.id === spaceId) ?? null,
    spaces: workspace.spaces,
    worktrees,
    repoRootPath: workspace.path,
  })
  if (!scope) {
    throw createAppError('space.not_found')
  }
  const spaces = [scope.targetSpace, ...scope.spaces.filter(space => space.id !== spaceId)]
  const nodeById = new Map(workspace.nodes.map(node => [node.id, node] as const))
  const nodes = [...new Set(spaces.flatMap(space => space.nodeIds))]
    .map(id => nodeById.get(id))
    .filter((node): node is NodeControlNode => node !== undefined)
  return {
    target: scope.targetSpace,
    spaces,
    archivedSpaceIds: scope.archivedSpaceIds,
    nodes,
    worktrees: scope.worktreeSpacesInScope,
  }
}

/**
 * Remove the scoped Spaces and nodes and append the archive record, as one document change.
 * Node relations are cleaned exactly like node deletion (task links, agent session history).
 */
export function applySpaceArchive(
  workspace: NodeControlWorkspace,
  scope: WorkerSpaceArchiveScope,
  record: NormalizedPersistedSpaceArchiveRecord,
  now: Date,
): NodeControlWorkspace {
  let next = workspace
  for (const node of scope.nodes) {
    next = removeNodeWithRelations(next, node, now)
  }
  return {
    ...next,
    spaces: next.spaces.filter(space => !scope.archivedSpaceIds.has(space.id)),
    activeSpaceId:
      next.activeSpaceId && scope.archivedSpaceIds.has(next.activeSpaceId)
        ? null
        : next.activeSpaceId,
    spaceArchiveRecords: [record, ...next.spaceArchiveRecords].slice(0, MAX_SPACE_ARCHIVE_RECORDS),
  }
}
