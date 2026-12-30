import type { ManagedClaudeResumeBindingOwnership } from '../contracts/managedClaudeLaunch'
import type { LabelColor, NodeLabelColorOverride } from '../types/labelColor'
import { normalizeLabelColor, normalizeNodeLabelColorOverride } from '../types/labelColor'
import { normalizeProjectIconId, type ProjectIconId } from '../types/projectIcon'
import { normalizeSpaceBoundary, type SpaceBoundary } from '../types/spaceBoundary'
import { normalizeNodeWorkerBinding, type NodeWorkerBinding } from '../types/nodeWorkerBinding'
import {
  normalizeEnvironmentVariables,
  normalizeOptionalSortOrder,
  normalizeOptionalString,
  normalizeScrollback,
  normalizeStringList,
  normalizeTerminalGeometry,
  type NormalizedTerminalGeometry,
} from './durableFields'
import {
  MAX_PULL_REQUEST_BASE_BRANCHES,
  MAX_SPACE_ARCHIVE_RECORDS,
  normalizeSpaceSortOrder,
} from './durableWorkspace'
import { normalizeManagedClaudeResumeBindingOwnership } from './managedClaudeResumeProjection'
import { isRecord } from './persistedStateValidationPrimitives'
export { normalizeScrollback, normalizeTerminalGeometry } from './durableFields'

/**
 * What the Worker stores. It guarantees the columns (types, ids, limits) with the shared field rules,
 * and keeps the JSON payloads of nodes and archives as they came: a client of another release may
 * have written fields this one does not know. Their durable form is decided where they are read
 * (`durableWorkspace.ts`), and storing a document must not change it.
 */
function normalizeFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function normalizeString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function normalizeNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

export type NormalizedPersistedNode = {
  managedClaudeResumeBindingOwnership?: ManagedClaudeResumeBindingOwnership | null
  id: string
  sessionId: string | null
  title: string
  titlePinnedByUser?: boolean
  titleIsLiteral?: boolean
  position: { x: number; y: number }
  width: number
  height: number
  kind: string
  profileId?: string | null
  runtimeKind?: string | null
  terminalGeometry: NormalizedTerminalGeometry | null
  workerBinding: NodeWorkerBinding | null
  terminalProviderHint?: string | null
  labelColorOverride: NodeLabelColorOverride
  sidebarSortOrder: number | null
  status: string | null
  startedAt: string | null
  endedAt: string | null
  exitCode: number | null
  lastError: string | null
  executionDirectory?: string | null
  expectedDirectory?: string | null
  agent: unknown | null
  task: unknown | null
  scrollback: string | null
}

export type NormalizedPersistedSpace = {
  id: string
  name: string
  directoryPath: string
  targetMountId: string | null
  parentSpaceId: string | null
  boundary: SpaceBoundary
  sortOrder: number
  pinned: boolean
  labelColor: LabelColor | null
  nodeIds: string[]
  rect: { x: number; y: number; width: number; height: number } | null
}

export type NormalizedPersistedWorkspace = {
  id: string
  name: string
  iconId: ProjectIconId | null
  path: string
  worktreesRoot: string
  pullRequestBaseBranchOptions: string[]
  environmentVariables: Record<string, string>
  spaceArchiveRecords: unknown[]
  viewport: { x: number; y: number; zoom: number }
  isMinimapVisible: boolean
  spaces: NormalizedPersistedSpace[]
  activeSpaceId: string | null
  nodes: NormalizedPersistedNode[]
  collapsedNodeIds?: string[]
  collapsedSpaceIds?: string[]
}

export type NormalizedPersistedAppState = {
  formatVersion: number
  activeWorkspaceId: string | null
  workspaces: NormalizedPersistedWorkspace[]
  settings: unknown
}

function normalizeViewport(value: unknown): { x: number; y: number; zoom: number } {
  if (!isRecord(value)) {
    return { x: 0, y: 0, zoom: 1 }
  }

  return {
    x: normalizeFiniteNumber(value.x, 0),
    y: normalizeFiniteNumber(value.y, 0),
    zoom: Math.max(0.01, normalizeFiniteNumber(value.zoom, 1)),
  }
}

function normalizeRect(
  value: unknown,
): { x: number; y: number; width: number; height: number } | null {
  if (!isRecord(value)) {
    return null
  }

  const x = value.x
  const y = value.y
  const width = value.width
  const height = value.height
  if (
    typeof x !== 'number' ||
    !Number.isFinite(x) ||
    typeof y !== 'number' ||
    !Number.isFinite(y) ||
    typeof width !== 'number' ||
    !Number.isFinite(width) ||
    typeof height !== 'number' ||
    !Number.isFinite(height)
  ) {
    return null
  }

  return { x, y, width, height }
}

function normalizeNodeIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.filter((nodeId): nodeId is string => typeof nodeId === 'string' && nodeId.length > 0)
}

export function normalizePersistedAppState(value: unknown): NormalizedPersistedAppState | null {
  if (!isRecord(value)) {
    return null
  }

  const formatVersionRaw = value.formatVersion
  const formatVersion =
    typeof formatVersionRaw === 'number' && Number.isFinite(formatVersionRaw)
      ? Math.max(0, Math.floor(formatVersionRaw))
      : 1

  const activeWorkspaceId = normalizeNullableString(value.activeWorkspaceId)
  const workspacesInput = Array.isArray(value.workspaces) ? value.workspaces : []
  const normalizedWorkspaces: NormalizedPersistedWorkspace[] = []

  for (const workspace of workspacesInput) {
    if (!isRecord(workspace)) {
      continue
    }

    const id = normalizeString(workspace.id).trim()
    if (id.length === 0) {
      continue
    }

    const nodesInput = Array.isArray(workspace.nodes) ? workspace.nodes : []
    const normalizedNodes: NormalizedPersistedNode[] = []

    for (const node of nodesInput) {
      if (!isRecord(node)) {
        continue
      }

      const nodeId = normalizeString(node.id).trim()
      if (nodeId.length === 0) {
        continue
      }

      const position = isRecord(node.position)
        ? {
            x: normalizeFiniteNumber(node.position.x, 0),
            y: normalizeFiniteNumber(node.position.y, 0),
          }
        : { x: 0, y: 0 }

      const sessionIdRaw = typeof node.sessionId === 'string' ? node.sessionId.trim() : ''
      const sessionId = sessionIdRaw.length > 0 ? sessionIdRaw : null

      const kind = normalizeString(node.kind, 'terminal')

      normalizedNodes.push({
        id: nodeId,
        sessionId,
        title: normalizeString(node.title),
        titlePinnedByUser: node.titlePinnedByUser === true,
        titleIsLiteral: node.titleIsLiteral === true,
        position,
        width: normalizeFiniteNumber(node.width, 0),
        height: normalizeFiniteNumber(node.height, 0),
        kind,
        profileId: normalizeOptionalString(node.profileId),
        runtimeKind: normalizeOptionalString(node.runtimeKind),
        terminalGeometry: normalizeTerminalGeometry(node.terminalGeometry),
        workerBinding: normalizeNodeWorkerBinding(node.workerBinding),
        ...(normalizeManagedClaudeResumeBindingOwnership(node.managedClaudeResumeBindingOwnership)
          ? {
              managedClaudeResumeBindingOwnership: normalizeManagedClaudeResumeBindingOwnership(
                node.managedClaudeResumeBindingOwnership,
              ),
            }
          : {}),
        terminalProviderHint: normalizeOptionalString(node.terminalProviderHint),
        labelColorOverride: normalizeNodeLabelColorOverride(node.labelColorOverride),
        sidebarSortOrder:
          kind === 'agent' ? (normalizeOptionalSortOrder(node.sidebarSortOrder) ?? null) : null,
        status: typeof node.status === 'string' ? node.status : null,
        startedAt: typeof node.startedAt === 'string' ? node.startedAt : null,
        endedAt: typeof node.endedAt === 'string' ? node.endedAt : null,
        exitCode:
          typeof node.exitCode === 'number' && Number.isFinite(node.exitCode)
            ? node.exitCode
            : null,
        lastError: typeof node.lastError === 'string' ? node.lastError : null,
        executionDirectory:
          typeof node.executionDirectory === 'string' ? node.executionDirectory : null,
        expectedDirectory:
          typeof node.expectedDirectory === 'string' ? node.expectedDirectory : null,
        agent: isRecord(node.agent) ? node.agent : null,
        task: isRecord(node.task) ? node.task : null,
        scrollback: normalizeScrollback(node.scrollback),
      })
    }

    const spacesInput = Array.isArray(workspace.spaces) ? workspace.spaces : []
    const normalizedSpaces: NormalizedPersistedSpace[] = []

    for (let index = 0; index < spacesInput.length; index += 1) {
      const space = spacesInput[index]
      if (!isRecord(space)) {
        continue
      }

      const spaceId = normalizeString(space.id).trim()
      if (spaceId.length === 0) {
        continue
      }

      normalizedSpaces.push({
        id: spaceId,
        name: normalizeString(space.name),
        directoryPath: normalizeString(space.directoryPath),
        targetMountId: normalizeOptionalString(space.targetMountId),
        parentSpaceId: normalizeOptionalString(space.parentSpaceId),
        boundary: normalizeSpaceBoundary(space.boundary ?? space.boundaryJson),
        sortOrder: normalizeSpaceSortOrder(space.sortOrder, index),
        pinned: normalizeBoolean(space.pinned, false),
        labelColor: normalizeLabelColor(space.labelColor),
        nodeIds: normalizeNodeIds(space.nodeIds),
        rect: normalizeRect(space.rect),
      })
    }

    normalizedWorkspaces.push({
      id,
      name: normalizeString(workspace.name),
      iconId: normalizeProjectIconId(workspace.iconId),
      path: normalizeString(workspace.path),
      worktreesRoot: normalizeString(workspace.worktreesRoot),
      pullRequestBaseBranchOptions: normalizeStringList(
        workspace.pullRequestBaseBranchOptions,
        MAX_PULL_REQUEST_BASE_BRANCHES,
      ),
      environmentVariables: normalizeEnvironmentVariables(workspace.environmentVariables),
      spaceArchiveRecords: (Array.isArray(workspace.spaceArchiveRecords)
        ? workspace.spaceArchiveRecords.filter(isRecord)
        : []
      ).slice(0, MAX_SPACE_ARCHIVE_RECORDS),
      viewport: normalizeViewport(workspace.viewport),
      isMinimapVisible: normalizeBoolean(workspace.isMinimapVisible, true),
      spaces: normalizedSpaces,
      activeSpaceId:
        typeof workspace.activeSpaceId === 'string' && workspace.activeSpaceId.length > 0
          ? normalizedSpaces.some(
              space => space.id === workspace.activeSpaceId && !space.parentSpaceId,
            )
            ? workspace.activeSpaceId
            : null
          : null,
      nodes: normalizedNodes,
      ...(Array.isArray(workspace.collapsedNodeIds) || Array.isArray(workspace.collapsedSpaceIds)
        ? {
            collapsedNodeIds: normalizeStringList(workspace.collapsedNodeIds),
            collapsedSpaceIds: normalizeStringList(workspace.collapsedSpaceIds),
          }
        : {}),
    })
  }

  return {
    formatVersion,
    activeWorkspaceId,
    workspaces: normalizedWorkspaces,
    settings: value.settings ?? {},
  }
}
