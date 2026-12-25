import { subscribePluginCommandFeedback } from '@contexts/plugins/presentation/renderer/pluginCommandFeedback'
import React, { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { toPersistedState } from '@contexts/workspace/presentation/renderer/utils/persistence'
import { useCanvasCommitProbe } from '@contexts/workspace/presentation/renderer'
import { EndpointOverviewProvider } from './components/EndpointOverviewProvider'
import { ConnectedAppHeader } from './components/ConnectedAppHeader'
import { AppShellBootBoundary } from './components/AppShellBootBoundary'
import { AppShellFrame } from './components/AppShellFrame'
import { AppShellOverlays } from './components/AppShellOverlays'
import { AppSettingsPage } from './components/AppSettingsPage'
import { WhatsNewDialog } from './components/WhatsNewDialog'
import { AppShellPopups } from './components/AppShellPopups'
import { AppPrimarySidebar } from './components/AppPrimarySidebar'
import { WorkspaceDirectoryPickerBridge } from './components/WorkspaceDirectoryPickerBridge'
import { ConnectedWorkspaceMain } from './components/WorkspaceMain'
import { WorkspaceSearchOverlay } from './components/WorkspaceSearchOverlay'
import { useHydrateAppState } from './hooks/useHydrateAppState'
import { useApplyUiFontScale } from './hooks/useApplyUiFontScale'
import { useApplyWindowAppearance } from './hooks/useApplyWindowAppearance'
import { useApplyUiTheme } from './hooks/useApplyUiTheme'
import { useApplyUiLanguage } from './hooks/useApplyUiLanguage'
import { useAppDocumentChrome } from './hooks/useAppDocumentChrome'
import { usePersistedAppState } from './hooks/usePersistedAppState'
import { useProjectContextMenuDismiss } from './hooks/useProjectContextMenuDismiss'
import { useProviderModelCatalog } from './hooks/useProviderModelCatalog'
import { useAppKeybindings } from './hooks/useAppKeybindings'
import { useAgentStandbyNotifications } from './hooks/useAgentStandbyNotifications'
import { useFloatingMessage } from './hooks/useFloatingMessage'
import { useQuitShortcutHint } from './hooks/useQuitShortcutHint'
import { useWorkspaceStateHandlers } from './hooks/useWorkspaceStateHandlers'
import { useAppUpdates } from './hooks/useAppUpdates'
import { useAppShellWorkspaceActions } from './hooks/useAppShellWorkspaceActions'
import { useShellOverlayState } from './hooks/useShellOverlayState'
import { useRendererDiagnosticsEngine } from './hooks/useRendererDiagnosticsEngine'
import { useAddProjectRequest } from './hooks/useAddProjectWizardRequest'
import { useWhatsNew } from './hooks/useWhatsNew'
import { useAppShellRuntimeLifecycles } from './hooks/useAppShellRuntimeLifecycles'
import { usePrimarySidebar } from './hooks/usePrimarySidebar'
import { useWebsiteWindowOcclusionSync } from './hooks/useWebsiteWindowOcclusionSync'
import { useCommandCenterShortcutHint } from './hooks/useCommandCenterShortcutHint'
import { useAppStore } from './store/useAppStore'
import {
  selectIsFirstRun,
  selectWorkspaceIds,
  useAppStoreSelection,
} from './store/appStoreSelectors'
import { useAgentWaitingSinceTracker } from './hooks/useAgentWaitingSince'
import { shallow } from 'zustand/shallow'
import { useSettingsPageNavigation } from './hooks/useSettingsPageNavigation'
import { useIssueReportUiDiagnostics } from './hooks/useIssueReportUiDiagnostics'

/** Centres the add-project popover, 360px wide, under a button. */
function anchorUnder(button: HTMLElement | null): { x: number; y: number } | undefined {
  if (!button) {
    return undefined
  }
  const rect = button.getBoundingClientRect()
  return { x: Math.round(rect.left + rect.width / 2 - 180), y: Math.round(rect.bottom + 12) }
}

export default function App(): React.JSX.Element {
  useIssueReportUiDiagnostics()
  const { t } = useTranslation()
  useRendererDiagnosticsEngine()
  useCanvasCommitProbe('App')
  // Only what the shell shows. The workspaces' documents are read where they are shown (the
  // header, the sidebar, the canvas host, the open dialogs) and by handlers when they run.
  const activeWorkspaceId = useAppStore(state => state.activeWorkspaceId)
  const workspaceIds = useAppStoreSelection(selectWorkspaceIds, shallow)
  const isFirstRun = useAppStoreSelection(selectIsFirstRun)
  const projectContextMenu = useAppStore(state => state.projectContextMenu)
  const projectMountManager = useAppStore(state => state.projectMountManager)
  const projectDeleteConfirmation = useAppStore(state => state.projectDeleteConfirmation)
  const agentSettings = useAppStore(state => state.agentSettings)
  const isSettingsOpen = useAppStore(state => state.isSettingsOpen)
  const settingsOpenPageId = useAppStore(state => state.settingsOpenPageId)
  const focusRequest = useAppStore(state => state.focusRequest)
  const currentNodeId = useAppStore(state => state.currentNodeId)
  const setProjectContextMenu = useAppStore(state => state.setProjectContextMenu)
  const setProjectMountManager = useAppStore(state => state.setProjectMountManager)
  const setProjectDeleteConfirmation = useAppStore(state => state.setProjectDeleteConfirmation)
  const setAgentSettings = useAppStore(state => state.setAgentSettings)

  const { isPersistReady } = useHydrateAppState({
    activeWorkspaceId,
    setAgentSettings,
  })

  const { providerModelCatalog } = useProviderModelCatalog({
    isSettingsOpen,
    agentSettings,
  })

  useApplyUiFontScale(agentSettings.uiFontSize)
  useApplyWindowAppearance(agentSettings)
  useApplyUiTheme(agentSettings.uiTheme)
  useApplyUiLanguage(agentSettings.language)

  const producePersistedState = useCallback(() => {
    const state = useAppStore.getState()
    return toPersistedState(state.workspaces, state.activeWorkspaceId, state.agentSettings)
  }, [])

  const { requestPersistFlush, flushPersistNow } = usePersistedAppState({
    isHydrated: isPersistReady,
    producePersistedState,
  })

  const { floatingMessage: generalFloatingMessage, showMessage: handleShowMessage } =
    useFloatingMessage()
  useEffect(() => subscribePluginCommandFeedback(handleShowMessage), [handleShowMessage])
  const floatingMessage = useQuitShortcutHint() ?? generalFloatingMessage
  const agentAttention = useAgentStandbyNotifications()

  const terminalDisplayCalibration = useAppShellRuntimeLifecycles({
    isPersistReady,
    requestPersistFlush,
    agentSettings,
    setAgentSettings,
  })

  useAppDocumentChrome()
  useAgentWaitingSinceTracker()

  const isPrimarySidebarCollapsed = agentSettings.isPrimarySidebarCollapsed === true
  const sidebarTriggerRef = useRef<HTMLButtonElement | null>(null)
  const toggleSidebarPinned = useCallback(() => {
    setAgentSettings(prev => ({
      ...prev,
      isPrimarySidebarCollapsed: !prev.isPrimarySidebarCollapsed,
    }))
  }, [setAgentSettings])
  const handleChangePreserveWindowSizesOnArrange = useCallback(
    (enabled: boolean) => {
      setAgentSettings(previous =>
        previous.preserveWindowSizesOnArrange === enabled
          ? previous
          : { ...previous, preserveWindowSizesOnArrange: enabled },
      )
    },
    [setAgentSettings],
  )

  const controlCenterButtonRef = useRef<HTMLButtonElement | null>(null)
  const agentPillRef = useRef<HTMLButtonElement | null>(null)
  const {
    isCommandCenterOpen,
    isControlCenterOpen,
    isPerformanceMonitorOpen,
    isIssueReportOpen,
    isWorkspaceSearchOpen,
    isSpaceArchivesOpen,
    isAddProjectWizardOpen,
    isAgentActivityOpen,
    addProjectWizardAnchor,
    addProjectWizardLocalPath,
    hasBlockingOverlay,
    toggleCommandCenter,
    closeCommandCenter,
    toggleControlCenter,
    closeControlCenter,
    togglePerformanceMonitor,
    closePerformanceMonitor,
    toggleIssueReport,
    closeIssueReport,
    openWorkspaceSearch,
    closeWorkspaceSearch,
    openSpaceArchives,
    closeSpaceArchives,
    openAddProjectWizard,
    closeAddProjectWizard,
    setAgentActivityOpen,
    closeTransientOverlays,
  } = useShellOverlayState()

  const hasBlockingShellOverlay =
    hasBlockingOverlay || projectMountManager !== null || projectDeleteConfirmation !== null

  const sidebar = usePrimarySidebar({
    isAvailable: !isFirstRun,
    isCollapsed: isPrimarySidebarCollapsed,
    hasBlockingOverlay: hasBlockingShellOverlay || isAddProjectWizardOpen,
    onTogglePinned: toggleSidebarPinned,
  })
  // The agent list drops over the canvas, so native website views must step aside for it too.
  useWebsiteWindowOcclusionSync(
    isSettingsOpen || hasBlockingShellOverlay || sidebar.isDrawerOpen || isAgentActivityOpen,
  )
  const {
    isFocusNodeTargetZoomPreviewing,
    setFocusNodeZoomPreviewing,
    settingsInitialPageId,
    handleOpenSettings,
    handleCloseSettings,
  } = useSettingsPageNavigation({
    closeTransientOverlays,
    closeSidebar: sidebar.close,
    flushPersistNow,
  })

  useAppKeybindings({
    enabled: isPersistReady && !isIssueReportOpen && projectDeleteConfirmation === null,
    settings: {
      disableAppShortcutsWhenTerminalFocused: agentSettings.disableAppShortcutsWhenTerminalFocused,
      keybindings: agentSettings.keybindings,
    },
    onToggleCommandCenter: toggleCommandCenter,
    onOpenSettings: handleOpenSettings,
    onTogglePrimarySidebar: () => {
      closeTransientOverlays()
      sidebar.toggle()
    },
    onNextAttention: () => {
      closeTransientOverlays()
      handleSelectNextAttention()
    },
    onAddProject: () => {
      closeTransientOverlays()
      void handleAddWorkspace()
    },
    onOpenWorkspaceSearch: () => {
      handleCloseSettings()
      openWorkspaceSearch()
    },
    workspaceIds,
    onSelectWorkspace: workspaceId => handleSelectWorkspace(workspaceId),
  })

  useEffect(() => {
    if (!isSettingsOpen && projectDeleteConfirmation === null) {
      return
    }

    closeTransientOverlays()
  }, [closeTransientOverlays, isSettingsOpen, projectDeleteConfirmation])

  useEffect(() => {
    if (!agentSettings.performanceMonitorHeaderButtonEnabled) {
      closePerformanceMonitor()
    }
  }, [agentSettings.performanceMonitorHeaderButtonEnabled, closePerformanceMonitor])

  const commandCenterShortcutHint = useCommandCenterShortcutHint(agentSettings.keybindings)

  const { updateState, checkForUpdates, downloadUpdate, installUpdate } = useAppUpdates({
    policy: agentSettings.updatePolicy,
    channel: agentSettings.updateChannel,
    onShowMessage: handleShowMessage,
  })

  const whatsNew = useWhatsNew({
    isPersistReady,
    updateState,
    settings: agentSettings,
    onChangeSettings: setAgentSettings,
  })

  const requestAddWorkspace = useAddProjectRequest(openAddProjectWizard, setFocusNodeZoomPreviewing)
  // Stable across the shell's renders, so the memoized workspace main does not re-render for it.
  const firstRunAddButtonRef = useRef<HTMLButtonElement | null>(null)
  const handleAddWorkspace = useCallback(
    (anchor?: { x: number; y: number }) => {
      handleCloseSettings()
      requestAddWorkspace({ anchor: anchor ?? anchorUnder(firstRunAddButtonRef.current) })
    },
    [handleCloseSettings, requestAddWorkspace],
  )
  const firstRunActions = useMemo(
    () => ({
      addProjectButtonRef: firstRunAddButtonRef,
      onAddProject: () => handleAddWorkspace(),
      onDropFolder: (localPath: string) =>
        requestAddWorkspace({ anchor: anchorUnder(firstRunAddButtonRef.current), localPath }),
      onRejectDrop: (message: string) => handleShowMessage(message, 'warning'),
    }),
    [handleAddWorkspace, handleShowMessage, requestAddWorkspace],
  )

  const {
    handleWorkspaceMinimapVisibilityChange,
    handleWorkspaceSpaceArchiveRecordRemove,
    handleAnyWorkspaceWorktreesRootChange,
    handleAnyWorkspaceEnvironmentVariablesChange,
  } = useWorkspaceStateHandlers({ requestPersistFlush })

  const {
    handleRemoveWorkspace,
    handleSelectWorkspace,
    handleSelectAgentNode,
    handleSelectNextAttention,
    handleSelectSpace,
    handleSelectActiveWorkspaceSpace,
    handleRequestRemoveProject,
    handleRequestManageProjectMounts,
    handleRequestOpenProjectInFileManager,
    handleReorderWorkspaces,
    handleReorderWorkspaceRootSpaces,
    handleReorderWorkspaceSidebarAgents,
  } = useAppShellWorkspaceActions({ requestPersistFlush, t, showMessage: handleShowMessage })

  useProjectContextMenuDismiss({
    projectContextMenu,
    setProjectContextMenu,
  })

  return (
    <AppShellBootBoundary isBootReady={isPersistReady}>
      <EndpointOverviewProvider>
        <AppShellFrame
          isFirstRun={isFirstRun}
          isSidebarCollapsed={isPrimarySidebarCollapsed}
          sidebar={sidebar}
        >
          <ConnectedAppHeader
            isFirstRun={isFirstRun}
            onOpenSettings={handleOpenSettings}
            sidebarTriggerRef={sidebarTriggerRef}
            sidebarIsDrawer={sidebar.isMobile}
            isSidebarOpen={sidebar.isOpen}
            onToggleSidebar={sidebar.toggle}
            onFocusAgentNode={handleSelectAgentNode}
            isAgentActivityOpen={isAgentActivityOpen}
            onAgentActivityOpenChange={setAgentActivityOpen}
            agentPillRef={agentPillRef}
            isControlCenterOpen={isControlCenterOpen}
            isCommandCenterOpen={isCommandCenterOpen}
            isPerformanceMonitorEnabled={agentSettings.performanceMonitorHeaderButtonEnabled}
            isPerformanceMonitorOpen={isPerformanceMonitorOpen}
            isIssueReportOpen={isIssueReportOpen}
            commandCenterShortcutHint={commandCenterShortcutHint}
            updateState={updateState}
            controlCenterButtonRef={controlCenterButtonRef}
            onToggleControlCenter={toggleControlCenter}
            onToggleCommandCenter={toggleCommandCenter}
            onTogglePerformanceMonitor={togglePerformanceMonitor}
            onClosePerformanceMonitor={closePerformanceMonitor}
            onCloseIssueReport={closeIssueReport}
            onCheckForUpdates={checkForUpdates}
            onDownloadUpdate={downloadUpdate}
            onInstallUpdate={installUpdate}
          />

          {isFirstRun ? null : (
            <AppPrimarySidebar
              controller={sidebar}
              isMenuOpen={projectContextMenu !== null}
              triggerRef={sidebarTriggerRef}
              onAddProject={handleAddWorkspace}
              onOpenSettings={handleOpenSettings}
              onSelectWorkspace={handleSelectWorkspace}
              onSelectSpace={(workspaceId, spaceId) => {
                handleSelectSpace(workspaceId, spaceId)
                sidebar.close()
              }}
              onOpenProjectContextMenu={setProjectContextMenu}
              onSelectAgentNode={(workspaceId, nodeId) => {
                handleSelectAgentNode(workspaceId, nodeId, { focusInput: !sidebar.isMobile })
                sidebar.close()
              }}
              currentNodeId={currentNodeId}
              onReorderWorkspaces={handleReorderWorkspaces}
              onReorderWorkspaceRootSpaces={handleReorderWorkspaceRootSpaces}
              onReorderWorkspaceSidebarAgents={handleReorderWorkspaceSidebarAgents}
            />
          )}

          <ConnectedWorkspaceMain
            agentSettings={agentSettings}
            terminalDisplayCalibration={terminalDisplayCalibration}
            focusRequest={focusRequest}
            isFocusNodeTargetZoomPreviewing={isSettingsOpen && isFocusNodeTargetZoomPreviewing}
            isSettingsPageOpen={isSettingsOpen}
            shortcutsEnabled={
              isPersistReady && !isSettingsOpen && !hasBlockingShellOverlay && !sidebar.isDrawerOpen
            }
            firstRunActions={firstRunActions}
            onShowMessage={handleShowMessage}
            onChangePreserveWindowSizesOnArrange={handleChangePreserveWindowSizesOnArrange}
            onOpenProjectContextMenu={setProjectContextMenu}
          />

          <AppSettingsPage
            isSettingsOpen={isSettingsOpen}
            settingsInitialPageId={settingsInitialPageId}
            openSettingsPageId={settingsOpenPageId}
            settings={agentSettings}
            updateState={updateState}
            modelCatalogByProvider={providerModelCatalog}
            onWorkspaceWorktreesRootChange={handleAnyWorkspaceWorktreesRootChange}
            onWorkspaceEnvironmentVariablesChange={handleAnyWorkspaceEnvironmentVariablesChange}
            isFocusNodeTargetZoomPreviewing={isFocusNodeTargetZoomPreviewing}
            onFocusNodeTargetZoomPreviewChange={setFocusNodeZoomPreviewing}
            onChangeSettings={setAgentSettings}
            onCheckForUpdates={checkForUpdates}
            onDownloadUpdate={downloadUpdate}
            onInstallUpdate={installUpdate}
            onReportIssue={toggleIssueReport}
            onCloseSettings={handleCloseSettings}
          />

          <WorkspaceSearchOverlay
            isOpen={isWorkspaceSearchOpen}
            onClose={closeWorkspaceSearch}
            onSelectSpace={handleSelectActiveWorkspaceSpace}
            panelWidth={agentSettings.workspaceSearchPanelWidth}
            onPanelWidthChange={nextWidth => {
              setAgentSettings(prev => ({
                ...prev,
                workspaceSearchPanelWidth: nextWidth,
              }))
            }}
          />
        </AppShellFrame>

        <AppShellOverlays
          floatingMessage={floatingMessage}
          notifications={agentAttention.notifications}
          agentPillRef={agentPillRef}
          isAgentListOpen={isAgentActivityOpen}
          dismissNotification={agentAttention.dismiss}
          resolveSystemNotificationTarget={agentAttention.resolveSystemNotificationTarget}
          onFocusAgentNode={handleSelectAgentNode}
          agentSettings={agentSettings}
          setAgentSettings={setAgentSettings}
          isControlCenterOpen={isControlCenterOpen}
          controlCenterAnchorRef={controlCenterButtonRef}
          onCloseControlCenter={closeControlCenter}
          onMinimapVisibilityChange={handleWorkspaceMinimapVisibilityChange}
          onOpenSettings={handleOpenSettings}
          onReportIssue={toggleIssueReport}
        />
        <AppShellPopups
          isCommandCenterOpen={isCommandCenterOpen}
          isPrimarySidebarCollapsed={!sidebar.isOpen}
          remoteWorkersEnabled
          onCloseCommandCenter={closeCommandCenter}
          onOpenWorkspaceSearch={() => {
            handleCloseSettings()
            openWorkspaceSearch()
          }}
          onOpenSettings={handleOpenSettings}
          onRequestOpenEndpoints={() => {
            handleOpenSettings('endpoints')
          }}
          onOpenSpaceArchives={openSpaceArchives}
          onTogglePrimarySidebar={sidebar.toggle}
          onAddWorkspace={handleAddWorkspace}
          onSelectWorkspace={handleSelectWorkspace}
          onSelectSpace={spaceId => {
            handleCloseSettings()
            handleSelectActiveWorkspaceSpace(spaceId)
          }}
          onSelectNode={handleSelectAgentNode}
          onNextAttention={handleSelectNextAttention}
          onReportIssue={toggleIssueReport}
          isSpaceArchivesOpen={isSpaceArchivesOpen}
          canvasInputModeSetting={agentSettings.canvasInputMode}
          canvasWheelBehaviorSetting={agentSettings.canvasWheelBehavior}
          canvasWheelZoomModifierSetting={agentSettings.canvasWheelZoomModifier}
          onDeleteSpaceArchiveRecord={handleWorkspaceSpaceArchiveRecordRemove}
          onCloseSpaceArchives={closeSpaceArchives}
          isAddProjectWizardOpen={isAddProjectWizardOpen}
          addProjectWizardAnchor={addProjectWizardAnchor}
          addProjectWizardLocalPath={addProjectWizardLocalPath}
          onCloseAddProjectWizard={closeAddProjectWizard}
          projectContextMenu={projectContextMenu}
          projectMountManager={projectMountManager}
          onCloseProjectMountManager={() => {
            setProjectMountManager(null)
          }}
          onRequestManageProjectMounts={handleRequestManageProjectMounts}
          onRequestOpenProjectInFileManager={handleRequestOpenProjectInFileManager}
          onRequestRemoveProject={handleRequestRemoveProject}
          projectDeleteConfirmation={projectDeleteConfirmation}
          onCancelProjectDelete={() => {
            setProjectDeleteConfirmation(null)
          }}
          onConfirmProjectDelete={() => {
            if (projectDeleteConfirmation) {
              void handleRemoveWorkspace(projectDeleteConfirmation.workspaceId)
            }
          }}
        />
        <WhatsNewDialog {...whatsNew} onClose={whatsNew.close} />
        <WorkspaceDirectoryPickerBridge />
      </EndpointOverviewProvider>
    </AppShellBootBoundary>
  )
}
