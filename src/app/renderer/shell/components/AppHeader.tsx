import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  DownloadIcon,
  MaximizeIcon,
  MinimizeIcon,
  SearchIcon,
  SettingsIcon,
  SidebarIcon,
  SlidersIcon,
  UndoIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { PixelSpinner } from '@app/renderer/components/ui/PixelSpinner'
import { useTranslation } from '@app/renderer/i18n'
import type { AppUpdateState } from '@shared/contracts/dto'
import { IssueReportDialog } from './IssueReportDialog'
import { PerformanceMonitorPanel } from './PerformanceMonitorPanel'
import { PerformanceStatusButton } from './PerformanceStatusButton'
import { Button } from '@app/renderer/components/ui/Button'
import { Tooltip } from '@app/renderer/components/ui/Tooltip'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import type { AgentActivitySummary } from '../utils/agentActivitySummary'
import { AppHeaderAgentActivity } from './AppHeaderAgentActivity'
import { useWindowFullScreen } from '../hooks/useWindowFullScreen'
import { useShellSlotRef } from '../shellSlots'

export function AppHeader({
  isFirstRun = false,
  onOpenSettings,
  sidebarIsDrawer = false,
  isSidebarOpen = false,
  onToggleSidebar,
  sidebarTriggerRef,
  activeWorkspaceName,
  activeWorkspacePath,
  activeSpaceName = null,
  agentActivity = null,
  onFocusAgentNode,
  isAgentActivityOpen = false,
  onAgentActivityOpenChange,
  agentPillRef,
  isControlCenterOpen,
  isCommandCenterOpen,
  isPerformanceMonitorEnabled,
  isPerformanceMonitorOpen,
  isIssueReportOpen,
  commandCenterShortcutHint,
  updateState,
  controlCenterButtonRef,
  onToggleControlCenter,
  onToggleCommandCenter,
  onTogglePerformanceMonitor,
  onClosePerformanceMonitor,
  onCloseIssueReport,
  onCheckForUpdates,
  onDownloadUpdate,
  onInstallUpdate,
}: {
  /** Without a project only settings, updates and the window's own controls are left. */
  isFirstRun?: boolean
  onOpenSettings?: () => void
  /** Narrow windows open the sidebar as a drawer; wider ones dock or hide it. */
  sidebarIsDrawer?: boolean
  isSidebarOpen?: boolean
  onToggleSidebar?: () => void
  sidebarTriggerRef?: React.Ref<HTMLButtonElement>
  activeWorkspaceName: string | null
  activeWorkspacePath: string | null
  /** The Space the canvas viewport is centred on. */
  activeSpaceName?: string | null
  agentActivity?: AgentActivitySummary | null
  onFocusAgentNode?: (workspaceId: string, nodeId: string) => void
  isAgentActivityOpen?: boolean
  onAgentActivityOpenChange?: (open: boolean) => void
  /** The agent pill, which the island's cards grow out of. */
  agentPillRef?: React.RefObject<HTMLButtonElement | null>
  isControlCenterOpen: boolean
  isCommandCenterOpen: boolean
  isPerformanceMonitorEnabled: boolean
  isPerformanceMonitorOpen: boolean
  isIssueReportOpen: boolean
  commandCenterShortcutHint: string
  updateState: AppUpdateState | null
  controlCenterButtonRef: React.Ref<HTMLButtonElement>
  onToggleControlCenter: () => void
  onToggleCommandCenter: () => void
  onTogglePerformanceMonitor: () => void
  onClosePerformanceMonitor: () => void
  onCloseIssueReport: () => void
  onCheckForUpdates: () => void
  onDownloadUpdate: () => void
  onInstallUpdate: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const isMac = typeof window !== 'undefined' && window.opencoveApi?.meta?.platform === 'darwin'
  const isWindows = typeof window !== 'undefined' && window.opencoveApi?.meta?.platform === 'win32'
  const isFullScreen = useWindowFullScreen()
  const commandCenterHint = t('appHeader.commandCenterHint', {
    shortcut: commandCenterShortcutHint,
  })
  const canvasToolsRef = useShellSlotRef('canvas-tools')
  const isBrowserRuntime =
    typeof window !== 'undefined' && window.opencoveApi?.meta?.runtime === 'browser'
  const updateAction = useMemo(() => {
    if (!updateState) {
      return null
    }

    if (updateState.status === 'available') {
      return {
        label: t('appHeader.updateAvailableShort'),
        title: t('appHeader.updateAvailableTitle', {
          version: updateState.latestVersion ?? updateState.currentVersion,
        }),
        icon: DownloadIcon,
        disabled: false,
        onClick: onDownloadUpdate,
      }
    }

    if (updateState.status === 'downloading') {
      return {
        label: `${Math.round(updateState.downloadPercent ?? 0)}%`,
        title: t('appHeader.updateDownloadingTitle', {
          version: updateState.latestVersion ?? updateState.currentVersion,
          percent: `${Math.round(updateState.downloadPercent ?? 0)}%`,
        }),
        icon: PixelSpinner,
        disabled: true,
        onClick: onCheckForUpdates,
      }
    }

    if (updateState.status === 'downloaded') {
      return {
        label: t('appHeader.restartToUpdateShort'),
        title: t('appHeader.restartToUpdateTitle', {
          version: updateState.latestVersion ?? updateState.currentVersion,
        }),
        icon: UndoIcon,
        disabled: false,
        onClick: onInstallUpdate,
      }
    }

    return null
  }, [onCheckForUpdates, onDownloadUpdate, onInstallUpdate, t, updateState])
  const UpdateActionIcon = updateAction?.icon ?? DownloadIcon

  const resolveFullscreenElement = useCallback((): Element | null => {
    if (typeof document === 'undefined') {
      return null
    }

    return (
      document.fullscreenElement ??
      (document as unknown as { webkitFullscreenElement?: Element | null })
        .webkitFullscreenElement ??
      null
    )
  }, [])

  const canToggleFullscreen = useMemo(() => {
    if (!isBrowserRuntime || typeof document === 'undefined') {
      return false
    }

    const element = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => void
    }
    return (
      typeof element.requestFullscreen === 'function' ||
      typeof element.webkitRequestFullscreen === 'function'
    )
  }, [isBrowserRuntime])

  const [isFullscreen, setIsFullscreen] = useState(() => resolveFullscreenElement() !== null)

  useEffect(() => {
    if (!isBrowserRuntime) {
      return
    }

    const handleFullscreenChange = () => {
      setIsFullscreen(resolveFullscreenElement() !== null)
    }

    document.addEventListener('fullscreenchange', handleFullscreenChange)
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange)

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange)
    }
  }, [isBrowserRuntime, resolveFullscreenElement])

  const toggleFullscreen = useCallback(async (): Promise<void> => {
    if (!canToggleFullscreen || typeof document === 'undefined') {
      return
    }

    try {
      if (resolveFullscreenElement() !== null) {
        const documentWithWebkit = document as Document & { webkitExitFullscreen?: () => void }
        if (typeof document.exitFullscreen === 'function') {
          await document.exitFullscreen()
        } else if (typeof documentWithWebkit.webkitExitFullscreen === 'function') {
          documentWithWebkit.webkitExitFullscreen()
        }

        return
      }

      const element = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => void
      }
      if (typeof element.requestFullscreen === 'function') {
        await element.requestFullscreen()
      } else if (typeof element.webkitRequestFullscreen === 'function') {
        element.webkitRequestFullscreen()
      }
    } catch {
      // ignore fullscreen request errors (e.g. denied without a user gesture)
    }
  }, [canToggleFullscreen, resolveFullscreenElement])

  return (
    <>
      <header
        className={[
          'app-header',
          isMac ? 'app-header--mac' : '',
          isWindows ? 'app-header--windows' : '',
          isFullScreen ? 'app-header--fullscreen' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        role="banner"
      >
        <div className="app-header__lead" hidden={isFirstRun}>
          <IconButton
            ref={sidebarTriggerRef}
            className="app-header__navigation-button"
            label={
              sidebarIsDrawer
                ? t('commandCenter.sidebar')
                : isSidebarOpen
                  ? t('commandCenter.commands.hidePrimarySidebar')
                  : t('commandCenter.commands.showPrimarySidebar')
            }
            data-testid={sidebarIsDrawer ? 'primary-sidebar-open' : 'app-header-sidebar-toggle'}
            aria-expanded={isSidebarOpen}
            aria-controls={sidebarIsDrawer ? 'primary-sidebar-navigation' : undefined}
            aria-haspopup={sidebarIsDrawer ? 'dialog' : undefined}
            onClick={onToggleSidebar}
          >
            <SidebarIcon size={18} />
          </IconButton>
        </div>

        <div className="app-header__place" hidden={isFirstRun}>
          <Tooltip
            content={[activeWorkspacePath, commandCenterHint].filter(Boolean).join('\n')}
            side="bottom"
          >
            <Button
              variant="ghost"
              size="sm"
              className="app-header__breadcrumb"
              data-testid="app-header-command-center"
              aria-haspopup="dialog"
              aria-expanded={isCommandCenterOpen}
              aria-label={[
                t('appHeader.commandCenter'),
                activeWorkspaceName,
                activeWorkspaceName ? activeSpaceName : null,
              ]
                .filter(Boolean)
                .join(', ')}
              onClick={onToggleCommandCenter}
            >
              <span className="app-header__project">{activeWorkspaceName ?? 'OpenCove'}</span>
              {activeWorkspaceName && activeSpaceName ? (
                <>
                  <span className="app-header__separator" aria-hidden="true">
                    /
                  </span>
                  <span className="app-header__space" data-testid="app-header-active-space">
                    {activeSpaceName}
                  </span>
                </>
              ) : null}
            </Button>
          </Tooltip>
        </div>

        {/* The canvas puts its create tools here; a narrow window leaves them on the canvas. */}
        {sidebarIsDrawer || isFirstRun ? null : (
          <div ref={canvasToolsRef} className="app-header__canvas-tools" />
        )}

        <div className="app-header__trailing">
          {agentActivity && onFocusAgentNode && onAgentActivityOpenChange ? (
            <AppHeaderAgentActivity
              summary={agentActivity}
              pillRef={agentPillRef}
              isOpen={isAgentActivityOpen}
              onOpenChange={onAgentActivityOpenChange}
              // A hover must not trade a panel you are using for the list; a click still does.
              canPreviewOnHover={
                !isControlCenterOpen &&
                !isCommandCenterOpen &&
                !isPerformanceMonitorOpen &&
                !isIssueReportOpen
              }
              onFocusAgent={onFocusAgentNode}
            />
          ) : null}
          {updateAction ? (
            <Tooltip content={updateAction.title} side="bottom" describe={false}>
              <Button
                variant="ghost"
                size="sm"
                className="app-header__update-button"
                data-testid="app-header-update"
                aria-label={updateAction.title}
                onClick={updateAction.onClick}
                disabled={updateAction.disabled}
              >
                <UpdateActionIcon size={18} />
                <span className="app-header__update-label">{updateAction.label}</span>
              </Button>
            </Tooltip>
          ) : null}
          {isBrowserRuntime ? (
            <IconButton
              className={`app-header__icon-button${isFullscreen ? ' app-header__icon-button--active' : ''}`}
              data-testid="app-header-fullscreen"
              label={isFullscreen ? t('appHeader.exitFullscreen') : t('appHeader.enterFullscreen')}
              aria-pressed={isFullscreen}
              onClick={() => {
                void toggleFullscreen()
              }}
              disabled={!canToggleFullscreen}
            >
              {isFullscreen ? <MinimizeIcon /> : <MaximizeIcon />}
            </IconButton>
          ) : null}
          <IconButton
            className="app-header__icon-button"
            data-testid="app-header-search"
            hidden={isFirstRun}
            label={commandCenterHint}
            aria-haspopup="dialog"
            onClick={onToggleCommandCenter}
          >
            <SearchIcon size={18} />
          </IconButton>
          <IconButton
            ref={controlCenterButtonRef}
            className={`app-header__icon-button${isControlCenterOpen ? ' app-header__icon-button--active' : ''}`}
            data-testid="app-header-control-center"
            hidden={isFirstRun}
            label={t('controlCenter.open')}
            aria-pressed={isControlCenterOpen}
            onClick={() => {
              onToggleControlCenter()
            }}
          >
            <SlidersIcon size={18} />
          </IconButton>
          {isPerformanceMonitorEnabled && !isFirstRun ? (
            <PerformanceStatusButton
              isOpen={isPerformanceMonitorOpen}
              onToggle={onTogglePerformanceMonitor}
            />
          ) : null}
          {isFirstRun ? (
            <IconButton
              className="app-header__icon-button"
              data-testid="app-header-settings"
              label={t('common.settings')}
              onClick={() => onOpenSettings?.()}
            >
              <SettingsIcon size={18} />
            </IconButton>
          ) : null}
        </div>
      </header>
      <IssueReportDialog
        isOpen={isIssueReportOpen}
        activeWorkspaceName={activeWorkspaceName}
        activeWorkspacePath={activeWorkspacePath}
        onClose={onCloseIssueReport}
      />
      {isPerformanceMonitorEnabled ? (
        <PerformanceMonitorPanel
          isOpen={isPerformanceMonitorOpen}
          onClose={onClosePerformanceMonitor}
        />
      ) : null}
    </>
  )
}
