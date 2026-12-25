import React, { useEffect } from 'react'
import type { AgentSettings } from '@contexts/settings/domain/agentSettings'
import type { FloatingMessageState } from '../hooks/useFloatingMessage'
import type { AgentNotificationTarget } from '../hooks/useAgentStandbyNotifications'
import { AppMessage } from './AppMessage'
import type { AgentStandbyNotification } from '../utils/agentStandbyNotification'
import { useAgentActivitySummary } from '../hooks/useAppHeaderActivity'
import { findActiveWorkspace, useAppStoreWhileActive } from '../store/appStoreSelectors'
import { useAppStore } from '../store/useAppStore'
import { AgentIsland } from './AgentIsland'
import { ControlCenter } from './ControlCenter'
import { formatKeyChord, resolveCommandKeybinding } from '@contexts/settings/domain/keybindings'
import type { SettingsPageId } from '@contexts/settings/presentation/renderer/SettingsPanel.shared'

type SetStateAction<T> = T | ((prev: T) => T)

/** The island with the agent activity it shows, selected here: the shell does not hold it. */
function ConnectedAgentIsland(
  props: Omit<React.ComponentProps<typeof AgentIsland>, 'summary'>,
): React.JSX.Element {
  return <AgentIsland {...props} summary={useAgentActivitySummary()} />
}

export function AppShellOverlays({
  floatingMessage,
  notifications,
  agentPillRef,
  isAgentListOpen,
  dismissNotification,
  resolveSystemNotificationTarget,
  onFocusAgentNode,
  agentSettings,
  setAgentSettings,
  isControlCenterOpen,
  controlCenterAnchorRef,
  onCloseControlCenter,
  onMinimapVisibilityChange,
  onOpenSettings,
  onReportIssue,
}: {
  floatingMessage: FloatingMessageState
  notifications: AgentStandbyNotification[]
  agentPillRef: React.RefObject<HTMLButtonElement | null>
  isAgentListOpen: boolean
  dismissNotification: (id: string) => void
  /** The Agent a clicked system notification names, while it is still known. */
  resolveSystemNotificationTarget: (id: string) => AgentNotificationTarget | null
  onFocusAgentNode: (workspaceId: string, nodeId: string) => void
  agentSettings: AgentSettings
  setAgentSettings: (action: SetStateAction<AgentSettings>) => void
  isControlCenterOpen: boolean
  controlCenterAnchorRef: React.RefObject<HTMLButtonElement | null>
  onCloseControlCenter: () => void
  onMinimapVisibilityChange: (isVisible: boolean) => void
  /** Opens Settings at a page, or where it was left. */
  onOpenSettings: (pageId?: SettingsPageId | null) => void
  onReportIssue: () => void
}): React.JSX.Element {
  // The control center shows the shown workspace's minimap switch, while it is open.
  const isMinimapVisible = useAppStoreWhileActive(
    isControlCenterOpen,
    state => findActiveWorkspace(state)?.isMinimapVisible ?? false,
    false,
  )
  const hasActiveWorkspace = useAppStoreWhileActive(
    isControlCenterOpen,
    state => findActiveWorkspace(state) !== null,
    false,
  )
  // A clicked system notification jumps exactly like a clicked card; the jump answers the Agent.
  useEffect(
    () =>
      window.opencoveApi?.system?.onNotificationActivated?.(({ id }) => {
        const target = resolveSystemNotificationTarget(id)
        if (target) {
          onFocusAgentNode(target.workspaceId, target.nodeId)
        }
      }),
    [onFocusAgentNode, resolveSystemNotificationTarget],
  )

  return (
    <>
      {floatingMessage ? (
        <AppMessage tone={floatingMessage.tone} text={floatingMessage.text} />
      ) : null}

      <ConnectedAgentIsland
        notifications={notifications}
        pillRef={agentPillRef}
        isListOpen={isAgentListOpen}
        contextVisibility={{
          showTask: agentSettings.standbyBannerShowTask,
          showSpace: agentSettings.standbyBannerShowSpace,
          showBranch: agentSettings.standbyBannerShowBranch,
          showPullRequest:
            agentSettings.standbyBannerShowPullRequest && agentSettings.githubPullRequestsEnabled,
        }}
        onActivate={notification => onFocusAgentNode(notification.workspaceId, notification.nodeId)}
        onDismiss={dismissNotification}
      />

      <ControlCenter
        isOpen={isControlCenterOpen}
        anchorRef={controlCenterAnchorRef}
        uiTheme={agentSettings.uiTheme}
        isMinimapVisible={isMinimapVisible}
        hasActiveWorkspace={hasActiveWorkspace}
        inAppNotificationsEnabled={agentSettings.standbyBannerEnabled}
        systemNotificationsEnabled={agentSettings.systemNotificationsEnabled}
        soundEnabled={agentSettings.notificationSoundEnabled}
        settingsShortcut={formatKeyChord(
          window.opencoveApi?.meta?.platform,
          resolveCommandKeybinding({
            commandId: 'app.openSettings',
            overrides: agentSettings.keybindings,
            platform: window.opencoveApi?.meta?.platform,
          }),
        )}
        onClose={() => {
          onCloseControlCenter()
        }}
        onChangeUiTheme={theme => {
          setAgentSettings(prev => ({
            ...prev,
            uiTheme: theme,
          }))
        }}
        onToggleMinimap={() => {
          const activeWorkspace = findActiveWorkspace(useAppStore.getState())
          if (!activeWorkspace) {
            return
          }

          onMinimapVisibilityChange(!activeWorkspace.isMinimapVisible)
        }}
        onChangeInAppNotifications={enabled => {
          setAgentSettings(prev => ({ ...prev, standbyBannerEnabled: enabled }))
        }}
        onChangeSystemNotifications={enabled => {
          setAgentSettings(prev => ({ ...prev, systemNotificationsEnabled: enabled }))
        }}
        onChangeSound={enabled => {
          setAgentSettings(prev => ({ ...prev, notificationSoundEnabled: enabled }))
        }}
        onOpenSettings={onOpenSettings}
        onReportIssue={onReportIssue}
      />
    </>
  )
}
