import React, { useCallback, useLayoutEffect, useRef } from 'react'
import { acquireInertRootLease } from '@app/renderer/components/ui/inertRootLease'
import type { AgentSettings } from '@contexts/settings/domain/agentSettings'
import type { TerminalClientDisplayCalibration } from '@contexts/settings/domain/terminalDisplayCalibration'
import { WorkspaceCanvas } from '@contexts/workspace/presentation/renderer/components/WorkspaceCanvas'
import type { WorkspaceCanvasMessageTone } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/types'
import type { FocusRequest, ProjectContextMenuState } from '../types'
import { useAppStore } from '../store/useAppStore'
import { useActiveWorkspaceTarget, type ActiveWorkspaceTarget } from '../store/appStoreSelectors'
import {
  approveTerminalFolder,
  retryTerminalPreparation,
} from '../hooks/terminalPreparationRecovery'
import { readAppliedTerminalDisplayCalibration } from '../hooks/useTerminalDisplayAlignmentLifecycle'
import { WorkspaceEmptyState } from './WorkspaceEmptyState'

// Module scope, so the memoized canvas gets the same function on every render of the shell.
function readAgentSettings(): AgentSettings {
  return useAppStore.getState().agentSettings
}

// Module scope for the same reason: the owner's applied calibration as the settings now allow it.
function readTerminalDisplayCalibration(): TerminalClientDisplayCalibration | null {
  return readAppliedTerminalDisplayCalibration(useAppStore.getState().agentSettings)
}

function WorkspaceMainComponent({
  activeWorkspace,
  agentSettings,
  terminalDisplayCalibration,
  focusRequest,
  isFocusNodeTargetZoomPreviewing,
  isSettingsPageOpen = false,
  shortcutsEnabled,
  onAddWorkspace,
  onShowMessage,
  onChangePreserveWindowSizesOnArrange,
  onOpenProjectContextMenu,
}: {
  activeWorkspace: ActiveWorkspaceTarget | null
  agentSettings: AgentSettings
  terminalDisplayCalibration: TerminalClientDisplayCalibration | null
  focusRequest: FocusRequest | null
  isFocusNodeTargetZoomPreviewing: boolean
  isSettingsPageOpen?: boolean
  shortcutsEnabled: boolean
  onAddWorkspace: () => void
  onShowMessage: (message: string, tone?: WorkspaceCanvasMessageTone) => void
  onChangePreserveWindowSizesOnArrange: (enabled: boolean) => void
  onOpenProjectContextMenu: (state: ProjectContextMenuState) => void
}): React.JSX.Element {
  const surfaceRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (isSettingsPageOpen && surfaceRef.current) {
      return acquireInertRootLease(surfaceRef.current)
    }
    return undefined
  }, [isSettingsPageOpen])
  // The canvas is memoized: a new function here would re-render all of it on every render of this
  // component, which happens on every render of the shell. Bound to the shown workspace's id.
  const activeWorkspaceId = activeWorkspace?.id ?? null
  const handleOpenSpaceContextMenu = useCallback(
    (spaceId: string, anchor: { x: number; y: number }) => {
      if (activeWorkspaceId === null) {
        return
      }
      onOpenProjectContextMenu({
        workspaceId: activeWorkspaceId,
        x: anchor.x,
        y: anchor.y,
        target: { kind: 'space', workspaceId: activeWorkspaceId, spaceId },
      })
    },
    [activeWorkspaceId, onOpenProjectContextMenu],
  )
  const surfaceProps = {
    ref: surfaceRef,
    className: `workspace-main${isSettingsPageOpen && !isFocusNodeTargetZoomPreviewing ? ' workspace-main--covered' : ''}`,
    'aria-hidden': isSettingsPageOpen || undefined,
  }
  if (!activeWorkspace) {
    return (
      <main {...surfaceProps}>
        <WorkspaceEmptyState onAddWorkspace={onAddWorkspace} />
      </main>
    )
  }

  const activeFocusRequest =
    focusRequest && focusRequest.workspaceId === activeWorkspace.id ? focusRequest : null
  const focusNodeId = activeFocusRequest?.kind === 'node' ? activeFocusRequest.nodeId : null
  const focusNodeInput =
    activeFocusRequest?.kind === 'node' ? activeFocusRequest.focusInput : undefined
  const focusSpaceId = activeFocusRequest?.kind === 'space' ? activeFocusRequest.spaceId : null
  const focusSequence = activeFocusRequest?.sequence ?? 0

  return (
    <main {...surfaceProps}>
      <WorkspaceCanvas
        workspaceId={activeWorkspace.id}
        onShowMessage={onShowMessage}
        workspacePath={activeWorkspace.path}
        environmentVariables={activeWorkspace.environmentVariables}
        worktreesRoot={activeWorkspace.worktreesRoot}
        onChangePreserveWindowSizesOnArrange={onChangePreserveWindowSizesOnArrange}
        activeSpaceId={activeWorkspace.activeSpaceId}
        onOpenSpaceContextMenu={handleOpenSpaceContextMenu}
        shortcutsEnabled={shortcutsEnabled}
        agentSettings={agentSettings}
        readAgentSettings={readAgentSettings}
        terminalDisplayCalibration={terminalDisplayCalibration}
        readTerminalDisplayCalibration={readTerminalDisplayCalibration}
        retryNodePreparation={retryTerminalPreparation}
        approveNodeFolder={approveTerminalFolder}
        isFocusNodeTargetZoomPreviewing={isFocusNodeTargetZoomPreviewing}
        focusNodeId={focusNodeId}
        focusNodeInput={focusNodeInput}
        focusSpaceId={focusSpaceId}
        focusSequence={focusSequence}
      />
    </main>
  )
}

export const WorkspaceMain = React.memo(WorkspaceMainComponent)

/**
 * Selects the shown workspace's configuration itself, so the shell does not hold a workspace's
 * document: a canvas write reaches neither the shell nor this component.
 */
export function ConnectedWorkspaceMain(
  props: Omit<React.ComponentProps<typeof WorkspaceMain>, 'activeWorkspace'>,
): React.JSX.Element {
  const activeWorkspace = useActiveWorkspaceTarget()
  return <WorkspaceMain {...props} activeWorkspace={activeWorkspace} />
}
