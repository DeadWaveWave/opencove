import React from 'react'
import type { WorkspaceState } from '@contexts/workspace/presentation/renderer/types'
import type {
  CanvasWheelBehavior,
  CanvasWheelZoomModifier,
} from '@contexts/settings/domain/agentSettings'
import type { ProjectContextMenuState, ProjectMountManagerState } from '../types'
import { shallow } from 'zustand/shallow'
import {
  selectWorkspaceIds,
  useAppStoreSelection,
  useAppStoreWhileActive,
} from '../store/appStoreSelectors'
import { CommandCenter } from './CommandCenter'
import { AddProjectWizardWindow } from './AddProjectWizardWindow'
import { DeleteProjectDialog } from './DeleteProjectDialog'
import { ProjectContextMenu } from './ProjectContextMenu'
import { ProjectMountManagerWindow } from './ProjectMountManagerWindow'
import { SpaceArchiveRecordsWindow } from './SpaceArchiveRecordsWindow'

const NO_WORKSPACES: WorkspaceState[] = []

interface ProjectDeleteConfirmation {
  workspaceId: string
  workspaceName: string
}

export function AppShellPopups({
  isCommandCenterOpen,
  isPrimarySidebarCollapsed,
  remoteWorkersEnabled,
  onCloseCommandCenter,
  onOpenSettings,
  onOpenWorkspaceSearch,
  onRequestOpenEndpoints,
  onOpenSpaceArchives,
  onTogglePrimarySidebar,
  onAddWorkspace,
  onSelectWorkspace,
  onSelectSpace,
  onSelectNode,
  onNextAttention,
  onReportIssue,
  isSpaceArchivesOpen,
  canvasInputModeSetting,
  canvasWheelBehaviorSetting,
  canvasWheelZoomModifierSetting,
  onDeleteSpaceArchiveRecord,
  onCloseSpaceArchives,
  isAddProjectWizardOpen,
  addProjectWizardAnchor,
  addProjectWizardLocalPath,
  onCloseAddProjectWizard,
  projectContextMenu,
  projectMountManager,
  onCloseProjectMountManager,
  onRequestManageProjectMounts,
  onRequestOpenProjectInFileManager,
  onRequestRemoveProject,
  projectDeleteConfirmation,
  onCancelProjectDelete,
  onConfirmProjectDelete,
}: {
  isCommandCenterOpen: boolean
  isPrimarySidebarCollapsed: boolean
  remoteWorkersEnabled: boolean
  onCloseCommandCenter: () => void
  onOpenSettings: () => void
  onOpenWorkspaceSearch: () => void
  onRequestOpenEndpoints: () => void
  onOpenSpaceArchives: () => void
  onTogglePrimarySidebar: () => void
  onAddWorkspace: () => void
  onSelectWorkspace: (workspaceId: string) => void
  onSelectSpace: (spaceId: string) => void
  onSelectNode: (workspaceId: string, nodeId: string) => void
  onNextAttention: () => void
  onReportIssue: () => void
  isSpaceArchivesOpen: boolean
  canvasInputModeSetting: 'mouse' | 'trackpad' | 'auto'
  canvasWheelBehaviorSetting: CanvasWheelBehavior
  canvasWheelZoomModifierSetting: CanvasWheelZoomModifier
  onDeleteSpaceArchiveRecord: (recordId: string) => void
  onCloseSpaceArchives: () => void
  isAddProjectWizardOpen: boolean
  addProjectWizardAnchor: { x: number; y: number }
  addProjectWizardLocalPath: string | null
  onCloseAddProjectWizard: () => void
  projectContextMenu: ProjectContextMenuState | null
  projectMountManager: ProjectMountManagerState | null
  onCloseProjectMountManager: () => void
  onRequestManageProjectMounts: (workspaceId: string) => void
  onRequestOpenProjectInFileManager: (workspaceId: string) => void
  onRequestRemoveProject: (workspaceId: string) => void
  projectDeleteConfirmation: ProjectDeleteConfirmation | null
  onCancelProjectDelete: () => void
  onConfirmProjectDelete: () => void
}): React.JSX.Element {
  // The documents are read while a popup that shows them is open, and not while all are closed:
  // a canvas write then renders nothing here.
  const showsDocuments =
    isCommandCenterOpen ||
    isSpaceArchivesOpen ||
    isAddProjectWizardOpen ||
    projectContextMenu !== null ||
    projectMountManager !== null
  const workspaces = useAppStoreWhileActive(
    showsDocuments,
    state => state.workspaces,
    NO_WORKSPACES,
  )
  const activeWorkspaceId = useAppStoreWhileActive(
    showsDocuments,
    state => state.activeWorkspaceId,
    null,
  )
  // Only the ids while closed: the command center's mount details stay loaded, so its remote
  // badge and mount keywords are there in the tick it opens.
  const projectIds = useAppStoreSelection(selectWorkspaceIds, shallow)
  const activeWorkspace = workspaces.find(workspace => workspace.id === activeWorkspaceId) ?? null
  const isRemovingProject = useAppStoreWhileActive(
    projectDeleteConfirmation !== null,
    state => state.isRemovingProject,
    false,
  )
  return (
    <>
      <CommandCenter
        isOpen={isCommandCenterOpen}
        activeWorkspace={activeWorkspace}
        workspaces={workspaces}
        projectIds={projectIds}
        isPrimarySidebarCollapsed={isPrimarySidebarCollapsed}
        onClose={() => {
          onCloseCommandCenter()
        }}
        onOpenSettings={() => {
          onOpenSettings()
        }}
        onOpenWorkspaceSearch={onOpenWorkspaceSearch}
        onOpenSpaceArchives={() => {
          onOpenSpaceArchives()
        }}
        onTogglePrimarySidebar={() => {
          onTogglePrimarySidebar()
        }}
        onAddWorkspace={() => {
          onAddWorkspace()
        }}
        onSelectWorkspace={workspaceId => {
          onSelectWorkspace(workspaceId)
        }}
        onSelectSpace={spaceId => {
          onSelectSpace(spaceId)
        }}
        onSelectNode={onSelectNode}
        onNextAttention={onNextAttention}
        onReportIssue={onReportIssue}
      />

      <SpaceArchiveRecordsWindow
        isOpen={isSpaceArchivesOpen}
        workspace={activeWorkspace}
        canvasInputModeSetting={canvasInputModeSetting}
        canvasWheelBehaviorSetting={canvasWheelBehaviorSetting}
        canvasWheelZoomModifierSetting={canvasWheelZoomModifierSetting}
        onDeleteRecord={onDeleteSpaceArchiveRecord}
        onClose={() => {
          onCloseSpaceArchives()
        }}
      />

      {isAddProjectWizardOpen ? (
        <AddProjectWizardWindow
          // The next dropped folder starts over, also while the window shows why the last one failed.
          key={addProjectWizardLocalPath}
          anchor={addProjectWizardAnchor}
          initialLocalPath={addProjectWizardLocalPath}
          existingWorkspaces={workspaces}
          remoteWorkersEnabled={remoteWorkersEnabled}
          onClose={() => {
            onCloseAddProjectWizard()
          }}
        />
      ) : null}

      {projectContextMenu ? (
        <ProjectContextMenu
          workspaces={workspaces}
          workspaceId={projectContextMenu.workspaceId}
          target={projectContextMenu.target}
          x={projectContextMenu.x}
          y={projectContextMenu.y}
          onRequestManageMounts={workspaceId => {
            onRequestManageProjectMounts(workspaceId)
          }}
          onRequestOpenInFileManager={workspaceId => {
            onRequestOpenProjectInFileManager(workspaceId)
          }}
          onRequestRemove={workspaceId => {
            onRequestRemoveProject(workspaceId)
          }}
        />
      ) : null}

      {projectMountManager ? (
        <ProjectMountManagerWindow
          workspace={
            workspaces.find(workspace => workspace.id === projectMountManager.workspaceId) ?? null
          }
          remoteWorkersEnabled={remoteWorkersEnabled}
          onClose={onCloseProjectMountManager}
          onRequestOpenEndpoints={onRequestOpenEndpoints}
        />
      ) : null}

      {projectDeleteConfirmation ? (
        <DeleteProjectDialog
          workspaceName={projectDeleteConfirmation.workspaceName}
          isRemoving={isRemovingProject}
          onCancel={() => {
            onCancelProjectDelete()
          }}
          onConfirm={() => {
            onConfirmProjectDelete()
          }}
        />
      ) : null}
    </>
  )
}
