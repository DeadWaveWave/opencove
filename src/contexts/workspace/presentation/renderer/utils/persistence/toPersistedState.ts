import { normalizeManagedClaudeResumeBindingOwnership } from '@shared/sync/managedClaudeResumeProjection'
import { DEFAULT_AGENT_SETTINGS, type AgentSettings } from '@contexts/settings/domain/agentSettings'
import type { PersistedAppState, WorkspaceState } from '../../types'
import { DEFAULT_WORKSPACE_MINIMAP_VISIBLE } from '../../types'
import { PERSISTED_APP_STATE_FORMAT_VERSION } from './constants'
import {
  normalizeEnvironmentVariables,
  normalizeDirectory,
  normalizeOptionalSortOrder,
  normalizeOptionalString,
  normalizeRect,
  normalizeStringList,
  normalizeTerminalGeometry,
  normalizeViewport,
} from '@shared/sync/durableFields'
import {
  MAX_PULL_REQUEST_BASE_BRANCHES,
  MAX_SPACE_ARCHIVE_RECORDS,
  normalizeSpaceSortOrder,
} from '@shared/sync/durableWorkspace'
import { normalizeLabelColor, normalizeNodeLabelColorOverride } from '@shared/types/labelColor'
import { normalizeProjectIconId } from '@shared/types/projectIcon'
import { normalizeSpaceBoundary } from '@shared/types/spaceBoundary'
import { normalizeNodeWorkerBinding } from '@shared/types/nodeWorkerBinding'
import { normalizeFolderNodeData } from '@shared/utils/folderNodeData'
import { useCanvasCollapseStore } from '../../store/useCanvasCollapseStore'
import { serializeCanvasCollapse } from '../canvasCollapse'

export function toPersistedState(
  workspaces: WorkspaceState[],
  activeWorkspaceId: string | null,
  settings: AgentSettings = DEFAULT_AGENT_SETTINGS,
): PersistedAppState {
  return {
    formatVersion: PERSISTED_APP_STATE_FORMAT_VERSION,
    activeWorkspaceId,
    workspaces: workspaces.map(workspace => {
      const persistedWorkspace = {
        id: workspace.id,
        name: workspace.name,
        iconId: normalizeProjectIconId(workspace.iconId),
        path: workspace.path,
        worktreesRoot: normalizeOptionalString(workspace.worktreesRoot) ?? '',
        pullRequestBaseBranchOptions: normalizeStringList(
          workspace.pullRequestBaseBranchOptions,
          MAX_PULL_REQUEST_BASE_BRANCHES,
        ),
        environmentVariables: normalizeEnvironmentVariables(workspace.environmentVariables),
        viewport: normalizeViewport(workspace.viewport),
        isMinimapVisible:
          typeof workspace.isMinimapVisible === 'boolean'
            ? workspace.isMinimapVisible
            : DEFAULT_WORKSPACE_MINIMAP_VISIBLE,
        spaces: workspace.spaces.map((space, index) => ({
          id: space.id,
          name: space.name,
          directoryPath: normalizeDirectory(space.directoryPath) ?? workspace.path,
          targetMountId: normalizeOptionalString(space.targetMountId),
          parentSpaceId: normalizeOptionalString(space.parentSpaceId),
          boundary: normalizeSpaceBoundary(space.boundary),
          sortOrder: normalizeSpaceSortOrder(space.sortOrder, index),
          pinned: space.pinned === true,
          labelColor: normalizeLabelColor(space.labelColor),
          nodeIds: normalizeStringList(space.nodeIds),
          rect: normalizeRect(space.rect),
        })),
        activeSpaceId:
          workspace.activeSpaceId &&
          workspace.spaces.some(
            space => space.id === workspace.activeSpaceId && !space.parentSpaceId,
          )
            ? workspace.activeSpaceId
            : null,
        spaceArchiveRecords: Array.isArray(workspace.spaceArchiveRecords)
          ? workspace.spaceArchiveRecords.slice(0, MAX_SPACE_ARCHIVE_RECORDS)
          : [],
        nodes: workspace.nodes.map(node => {
          const sessionId =
            normalizeOptionalString(
              node.data.managedClaudeResumeBindingOwnership?.runtimeSessionId,
            ) ??
            normalizeOptionalString(node.data.sessionId) ??
            (node.data.runtimeSessionBinding?.phase === 'preparing'
              ? normalizeOptionalString(node.data.runtimeSessionBinding.sessionId)
              : null)

          return {
            id: node.id,
            ...(sessionId ? { sessionId } : {}),
            title: node.data.title,
            titlePinnedByUser: node.data.titlePinnedByUser === true,
            titleIsLiteral: node.data.titleIsLiteral === true,
            position: node.position,
            width: node.data.width,
            height: node.data.height,
            kind: node.data.kind,
            profileId: normalizeOptionalString(node.data.profileId),
            runtimeKind: node.data.runtimeKind,
            terminalGeometry: normalizeTerminalGeometry(node.data.terminalGeometry),
            workerBinding: normalizeNodeWorkerBinding(node.data.workerBinding),
            ...(normalizeManagedClaudeResumeBindingOwnership(
              node.data.managedClaudeResumeBindingOwnership,
            )
              ? {
                  managedClaudeResumeBindingOwnership: normalizeManagedClaudeResumeBindingOwnership(
                    node.data.managedClaudeResumeBindingOwnership,
                  ),
                }
              : {}),
            labelColorOverride: normalizeNodeLabelColorOverride(node.data.labelColorOverride),
            sidebarSortOrder:
              node.data.kind === 'agent'
                ? normalizeOptionalSortOrder(node.data.sidebarSortOrder)
                : undefined,
            status: node.data.status,
            startedAt: node.data.startedAt,
            endedAt: node.data.endedAt,
            exitCode: node.data.exitCode,
            lastError: node.data.lastError,
            scrollback: null,
            executionDirectory: normalizeDirectory(node.data.executionDirectory),
            expectedDirectory: normalizeDirectory(node.data.expectedDirectory),
            terminalProviderHint: node.data.terminalProviderHint ?? null,
            agent:
              node.data.kind === 'terminal'
                ? (node.data.terminalAgentBinding ?? null)
                : node.data.agent,
            task:
              node.data.kind === 'note'
                ? node.data.note
                : node.data.kind === 'role'
                  ? (node.data.role ?? null)
                  : node.data.kind === 'image'
                    ? node.data.image
                    : node.data.kind === 'document'
                      ? node.data.document
                      : node.data.kind === 'folder'
                        ? normalizeFolderNodeData(node.data.folder)
                        : node.data.kind === 'website'
                          ? node.data.website
                          : node.data.kind === 'plugin'
                            ? (node.data.plugin ?? null)
                            : node.data.task,
          }
        }),
      }

      const collapse = useCanvasCollapseStore.getState().workspaces[workspace.id]
      if (!collapse) {
        return persistedWorkspace
      }

      return {
        ...persistedWorkspace,
        ...serializeCanvasCollapse(collapse),
      }
    }),
    settings,
  }
}
