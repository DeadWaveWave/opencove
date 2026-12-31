import type {
  Complete,
  NormalizedPersistedSpaceArchiveRecord,
} from '../contracts/normalizedPersistedAppState'
import type {
  PersistedSpaceContract,
  PersistedWorkspaceContract,
} from '../contracts/persistedAppState'
import { normalizeLabelColor } from '../types/labelColor'
import { normalizeProjectIconId } from '../types/projectIcon'
import { normalizeSpaceBoundary } from '../types/spaceBoundary'
import {
  normalizeDirectory,
  normalizeEnvironmentVariables,
  normalizeOptionalString,
  normalizeRecordList,
  normalizeRect,
  normalizeStringList,
  normalizeViewport,
} from './durableFields'
import { normalizeDurableNode, type DurableNode } from './durableNode'
import { normalizeDurableSpaceArchive } from './durableSpaceArchive'
import { isFiniteNumber, isRecord } from './persistedStateValidationPrimitives'

export const MAX_SPACE_ARCHIVE_RECORDS = 50
export const MAX_PULL_REQUEST_BASE_BRANCHES = 50

export type DurableSpace = Complete<PersistedSpaceContract>
export type DurableWorkspace = Complete<
  Omit<PersistedWorkspaceContract, 'nodes' | 'spaces' | 'spaceArchiveRecords'>,
  'collapsedNodeIds' | 'collapsedSpaceIds'
> & {
  nodes: DurableNode[]
  spaces: DurableSpace[]
  spaceArchiveRecords: NormalizedPersistedSpaceArchiveRecord[]
}

/** Spaces are read back in this order; one that never had an order keeps its place in the list. */
export function normalizeSpaceSortOrder(value: unknown, index: number): number {
  return isFiniteNumber(value) ? Math.max(0, Math.floor(value)) : index
}

function normalizeDurableSpace(
  value: unknown,
  index: number,
  fallbackDirectory: string,
  nodeIds: ReadonlySet<string>,
): DurableSpace | null {
  if (!isRecord(value) || typeof value.name !== 'string') {
    return null
  }
  const id = normalizeOptionalString(value.id)
  if (!id) {
    return null
  }
  return {
    id,
    name: value.name,
    directoryPath: normalizeDirectory(value.directoryPath) ?? fallbackDirectory,
    targetMountId: normalizeOptionalString(value.targetMountId),
    parentSpaceId: normalizeOptionalString(value.parentSpaceId),
    boundary: normalizeSpaceBoundary(value.boundary),
    sortOrder: normalizeSpaceSortOrder(value.sortOrder, index),
    pinned: value.pinned === true,
    labelColor: normalizeLabelColor(value.labelColor),
    nodeIds: normalizeStringList(value.nodeIds).filter(nodeId => nodeIds.has(nodeId)),
    rect: normalizeRect(value.rect),
  }
}

/**
 * The one durable form of a workspace. Merge ancestors, comparison images and hydration all start
 * from it, so the same stored bytes mean the same content to every owner. It leaves out entries that
 * cannot be used; whether a damaged document may be merged at all is decided by
 * `isPersistedAppState`, before this.
 */
export function normalizeDurableWorkspace(value: unknown): DurableWorkspace | null {
  if (!isRecord(value) || !Array.isArray(value.nodes)) {
    return null
  }
  const id = normalizeOptionalString(value.id)
  const { name, path } = value
  if (!id || typeof name !== 'string' || typeof path !== 'string') {
    return null
  }
  const nodes = value.nodes.map(normalizeDurableNode).filter(node => node !== null)
  const nodeIds = new Set(nodes.map(node => node.id))
  const spaces = (Array.isArray(value.spaces) ? value.spaces : [])
    .map((space, index) => normalizeDurableSpace(space, index, path, nodeIds))
    .filter(space => space !== null)
  const activeSpaceId = normalizeOptionalString(value.activeSpaceId)
  return {
    id,
    name,
    iconId: normalizeProjectIconId(value.iconId),
    path,
    worktreesRoot: normalizeOptionalString(value.worktreesRoot) ?? '',
    pullRequestBaseBranchOptions: normalizeStringList(
      value.pullRequestBaseBranchOptions,
      MAX_PULL_REQUEST_BASE_BRANCHES,
    ),
    environmentVariables: normalizeEnvironmentVariables(value.environmentVariables),
    nodes,
    viewport: normalizeViewport(value.viewport),
    isMinimapVisible: value.isMinimapVisible !== false,
    spaces,
    activeSpaceId: spaces.some(space => space.id === activeSpaceId && !space.parentSpaceId)
      ? activeSpaceId
      : null,
    spaceArchiveRecords: normalizeRecordList(
      value.spaceArchiveRecords,
      record => normalizeDurableSpaceArchive(record, path),
      MAX_SPACE_ARCHIVE_RECORDS,
    ),
    ...(Array.isArray(value.collapsedNodeIds) || Array.isArray(value.collapsedSpaceIds)
      ? {
          collapsedNodeIds: normalizeStringList(value.collapsedNodeIds),
          collapsedSpaceIds: normalizeStringList(value.collapsedSpaceIds),
        }
      : {}),
  }
}
