import React from 'react'
import type { AgentProvider, AgentSettings } from '@contexts/settings/domain/agentSettings'
import type { WorkspaceState } from '@contexts/workspace/presentation/renderer/types'
import { useAppStoreWhileActive } from '../store/appStoreSelectors'
import type { AppUpdateState } from '@shared/contracts/dto'
import { SettingsPanel } from '@contexts/settings/presentation/renderer/SettingsPanel'
import { useCoverShellWall } from '../shellWallLayer'
import type { SettingsPageId } from '@contexts/settings/presentation/renderer/SettingsPanel.shared'

const NO_WORKSPACES: WorkspaceState[] = []

interface ProviderModelCatalogEntry {
  models: string[]
  source: string | null
  fetchedAt: string | null
  isLoading: boolean
  error: string | null
}

export function AppSettingsPage({
  isSettingsOpen,
  settingsInitialPageId,
  openSettingsPageId,
  settings,
  updateState,
  modelCatalogByProvider,
  onWorkspaceWorktreesRootChange,
  onWorkspaceEnvironmentVariablesChange,
  isFocusNodeTargetZoomPreviewing,
  onFocusNodeTargetZoomPreviewChange,
  onChangeSettings,
  onCheckForUpdates,
  onDownloadUpdate,
  onInstallUpdate,
  onReportIssue,
  onCloseSettings,
}: {
  isSettingsOpen: boolean
  settingsInitialPageId: SettingsPageId | null
  openSettingsPageId: SettingsPageId | null
  settings: AgentSettings
  updateState: AppUpdateState | null
  modelCatalogByProvider: Record<AgentProvider, ProviderModelCatalogEntry>
  onWorkspaceWorktreesRootChange: (workspaceId: string, worktreesRoot: string) => void
  onWorkspaceEnvironmentVariablesChange: (
    workspaceId: string,
    environmentVariables: Record<string, string>,
  ) => void
  isFocusNodeTargetZoomPreviewing: boolean
  onFocusNodeTargetZoomPreviewChange: (isPreviewing: boolean) => void
  onChangeSettings: (settings: AgentSettings) => void
  onCheckForUpdates: () => void
  onDownloadUpdate: () => void
  onInstallUpdate: () => void
  onReportIssue: () => void
  onCloseSettings: () => void
}): React.JSX.Element {
  // The settings sheet covers the canvas, except while it previews the focus zoom over it.
  useCoverShellWall(isSettingsOpen && !isFocusNodeTargetZoomPreviewing)
  // The projects' settings are shown while the page is open; a canvas write renders nothing here
  // while it is closed.
  const workspaces = useAppStoreWhileActive(
    isSettingsOpen,
    state => state.workspaces,
    NO_WORKSPACES,
  )
  return (
    <>
      {isSettingsOpen ? (
        <SettingsPanel
          initialPageId={settingsInitialPageId}
          settings={settings}
          openPageId={openSettingsPageId}
          updateState={updateState}
          modelCatalogByProvider={modelCatalogByProvider}
          workspaces={workspaces}
          onWorkspaceWorktreesRootChange={onWorkspaceWorktreesRootChange}
          onWorkspaceEnvironmentVariablesChange={onWorkspaceEnvironmentVariablesChange}
          isFocusNodeTargetZoomPreviewing={isFocusNodeTargetZoomPreviewing}
          onFocusNodeTargetZoomPreviewChange={onFocusNodeTargetZoomPreviewChange}
          onChange={onChangeSettings}
          onCheckForUpdates={onCheckForUpdates}
          onDownloadUpdate={onDownloadUpdate}
          onInstallUpdate={onInstallUpdate}
          onReportIssue={onReportIssue}
          onClose={onCloseSettings}
        />
      ) : null}
    </>
  )
}
