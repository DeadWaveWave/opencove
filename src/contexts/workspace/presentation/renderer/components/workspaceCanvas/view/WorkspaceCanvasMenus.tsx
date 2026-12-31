import React from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { toFailureMessage } from '@app/renderer/shell/utils/format'
import { OPEN_TARGET_FAILURE_REASONS } from '@shared/contracts/dto/workspace'
import type { OpenTargetFailureReason } from '@shared/contracts/dto'
import { OpenCoveAppError } from '@shared/errors/appError'
import type { WorkspaceCanvasViewProps } from '../WorkspaceCanvasView.types'
import type { CanvasInteractionState } from '../../../store/canvasStore.interaction'
import type { CanvasUiState } from '../../../store/canvasStore.ui'
import type { CanvasSelectionState } from '../../../store/canvasStore.selection'
import {
  useCanvasInteraction,
  useCanvasInteractionCommands,
  useCanvasSelection,
  useCanvasUi,
  useCanvasUiCommands,
} from '../../../store/canvasStoreContext'
import { useCanvasCommands } from '../canvasCommands.context'
import { resolveNoteWindowText } from '../hooks/useNoteToTaskConversion'
import { useWorkspaceCanvasMenuDismissals } from './useCanvasMenuDismissals'
import { useSpacePathOpeners } from './useSpacePathOpeners'
import {
  CLOSED_CANVAS_ARRANGE_FLAGS,
  resolveCanvasArrangeFlags,
  useWorkspaceCanvasSpaceMenuState,
} from '../hooks/useCanvasSpaceMenuState'
import { WorkspaceContextMenu } from './WorkspaceContextMenu'
import { WorkspaceSpaceActionMenu } from './WorkspaceSpaceActionMenu'

const selectContextMenu = (ui: CanvasUiState) => ui.contextMenu
const selectSpaceActionMenu = (ui: CanvasUiState) => ui.spaceActionMenu
const selectMagneticSnappingEnabled = (interaction: CanvasInteractionState) =>
  interaction.magneticSnappingEnabled

// The one selected window, or none: the menus render for a change of this, not for every
// selection change.
const selectSoleSelectedNodeId = (selection: CanvasSelectionState): string | null =>
  selection.nodeIds.length === 1 ? selection.nodeIds[0] : null

function readOpenTargetFailureReason(error: unknown): OpenTargetFailureReason | null {
  if (!(error instanceof OpenCoveAppError) || error.code !== 'workspace.open_target_failed') {
    return null
  }

  const reason = error.params?.reason
  return OPEN_TARGET_FAILURE_REASONS.find(candidate => candidate === reason) ?? null
}

export function WorkspaceCanvasMenus({
  nodes,
  spaces,
  workspaceId,
  workspacePath,
  agentSettings,
}: Pick<
  WorkspaceCanvasViewProps,
  'nodes' | 'spaces' | 'workspaceId' | 'workspacePath' | 'agentSettings'
>): React.JSX.Element {
  const {
    create,
    agents,
    roles,
    arrange,
    spaces: spaceCommands,
    worktrees,
    selection,
    shell,
  } = useCanvasCommands()
  const { t } = useTranslation()
  const projectRoles = agentSettings.projectRolesByWorkspaceId[workspaceId] ?? []
  // The menus' leaf owns the subscriptions: opening a menu re-renders this component only.
  const contextMenu = useCanvasUi(selectContextMenu)
  const spaceActionMenu = useCanvasUi(selectSpaceActionMenu)
  const ui = useCanvasUiCommands()
  const soleSelectedNodeId = useCanvasSelection(selectSoleSelectedNodeId)
  const magneticSnappingEnabled = useCanvasInteraction(selectMagneticSnappingEnabled)
  const { toggleMagneticSnapping } = useCanvasInteractionCommands()
  useWorkspaceCanvasMenuDismissals()

  const { activeMenuSpace, canCreateWorktreeForActiveMenuSpace } = useWorkspaceCanvasSpaceMenuState(
    { spaceActionMenu, spaces, workspacePath },
  )
  // Main decides from the mount whether the Space is on this computer; the renderer cannot.
  const pathOpenerScope = React.useMemo(() => {
    if (activeMenuSpace === null) {
      return null
    }
    const directory = activeMenuSpace.directoryPath.trim()
    return {
      path: directory.length > 0 ? directory : workspacePath,
      projectRoot: workspacePath,
      mountId: activeMenuSpace.targetMountId ?? null,
    }
  }, [activeMenuSpace, workspacePath])
  const availablePathOpeners = useSpacePathOpeners(spaceActionMenu, pathOpenerScope)
  const isAnyMenuOpen = contextMenu !== null || spaceActionMenu !== null
  const { canArrangeAll, canArrangeCanvas, canArrangeActiveSpace } = React.useMemo(
    () =>
      isAnyMenuOpen
        ? resolveCanvasArrangeFlags(nodes, spaces, activeMenuSpace)
        : CLOSED_CANVAS_ARRANGE_FLAGS,
    [activeMenuSpace, isAnyMenuOpen, nodes, spaces],
  )
  // A note can become a task when it is the only selected window; an empty note cannot.
  const soleSelectedNoteText = React.useMemo(
    () =>
      resolveNoteWindowText(
        soleSelectedNodeId === null ? null : nodes.find(node => node.id === soleSelectedNodeId),
      ),
    [nodes, soleSelectedNodeId],
  )
  const canConvertSelectedNoteToTask = soleSelectedNoteText !== null
  const isConvertSelectedNoteToTaskDisabled =
    soleSelectedNoteText !== null && soleSelectedNoteText.trim().length === 0
  const arrangePreserveWindowSizes = agentSettings.preserveWindowSizesOnArrange
  const arrangeStyle = React.useMemo(
    () => ({ alignCanonicalSizes: !arrangePreserveWindowSizes }),
    [arrangePreserveWindowSizes],
  )

  return (
    <>
      <WorkspaceContextMenu
        contextMenu={contextMenu}
        closeContextMenu={ui.closeMenus}
        createTerminalNode={create.terminalFromMenu}
        createNoteNodeFromContextMenu={create.noteFromMenu}
        createWebsiteNodeFromContextMenu={create.websiteFromMenu}
        createPluginNodeFromContextMenu={create.pluginFromMenu}
        websiteWindowsEnabled={agentSettings.websiteWindowPolicy.enabled}
        createTaskFromContextMenu={create.taskFromMenu}
        openRoleCreator={roles.openCreator}
        openAgentLauncher={agents.openLauncher}
        agentProviderOrder={agentSettings.agentProviderOrder}
        agentExecutablePathOverrideByProvider={agentSettings.agentExecutablePathOverrideByProvider}
        openAgentLauncherForProvider={agents.openLauncherForProvider}
        projectRoles={projectRoles}
        runProjectRoleFromContextMenu={roles.runFromMenu}
        openRoleEditor={roles.openEditor}
        deleteProjectRole={roles.deleteRole}
        createRoleFromTemplate={roles.createFromTemplate}
        quickCommands={agentSettings.quickCommands}
        quickPhrases={agentSettings.quickPhrases}
        runQuickCommand={create.runQuickCommand}
        insertQuickPhrase={create.insertQuickPhrase}
        openQuickMenuSettings={create.openQuickMenuSettings}
        keybindings={agentSettings.keybindings}
        spaces={spaces}
        magneticSnappingEnabled={magneticSnappingEnabled}
        onToggleMagneticSnapping={toggleMagneticSnapping}
        arrangePreserveWindowSizes={arrangePreserveWindowSizes}
        onChangeArrangePreserveWindowSizes={arrange.setPreserveSizes}
        canArrangeAll={canArrangeAll}
        canArrangeCanvas={canArrangeCanvas}
        arrangeAll={arrange.all}
        arrangeCanvas={arrange.canvas}
        arrangeInSpace={arrange.inSpace}
        createSpaceFromSelectedNodes={spaceCommands.createFromSelection}
        createSpaceFromNodeDirectory={spaceCommands.createFromDirectory}
        createChildSpaceInParent={spaceCommands.createChild}
        createEmptySpaceAtPoint={spaceCommands.createEmptyAtPoint}
        clearNodeSelection={selection.clear}
        canConvertSelectedNoteToTask={canConvertSelectedNoteToTask}
        isConvertSelectedNoteToTaskDisabled={isConvertSelectedNoteToTaskDisabled}
        convertSelectedNoteToTask={selection.convertSelectedNote}
        setSelectedNodeLabelColorOverride={selection.setLabelColorOverride}
      />
      <WorkspaceSpaceActionMenu
        menu={spaceActionMenu}
        availableOpeners={availablePathOpeners}
        canArrange={canArrangeActiveSpace}
        canCreateWorktree={canCreateWorktreeForActiveMenuSpace}
        canArchive={activeMenuSpace !== null}
        currentLabelColor={activeMenuSpace?.labelColor ?? null}
        closeMenu={ui.closeSpaceActionMenu}
        setSpaceLabelColor={spaceCommands.setLabelColor}
        preserveWindowSizes={arrangePreserveWindowSizes}
        onChangePreserveWindowSizes={arrange.setPreserveSizes}
        onArrange={spaceId => arrange.inSpace(spaceId, arrangeStyle)}
        onCreateWorktree={anchor => {
          if (activeMenuSpace) {
            worktrees.openCreate(activeMenuSpace.id, anchor)
          }
        }}
        onArchive={anchor => {
          if (activeMenuSpace) {
            worktrees.openArchive(activeMenuSpace.id, anchor)
          }
        }}
        onCopyPath={() => {
          if (activeMenuSpace) {
            return spaceCommands.copyPath(activeMenuSpace.id)
          }
        }}
        onOpenPath={async openerId => {
          if (!activeMenuSpace) {
            return
          }

          try {
            await spaceCommands.openPath(activeMenuSpace.id, openerId)
          } catch (error) {
            const opener = availablePathOpeners.find(candidate => candidate.id === openerId)
            if (opener?.kind !== 'custom') {
              throw error
            }

            // Any other failure of a custom target (a refused request, a lost Worker) reads as
            // "could not start": the user asked for a program to run and it did not.
            const reason = readOpenTargetFailureReason(error) ?? 'start_failed'

            shell.showMessage?.(
              toFailureMessage(error, () =>
                t('messages.openTargetFailed', {
                  name: opener.label,
                  reason: t(`messages.openTargetFailure.${reason}`),
                }),
              ),
              'error',
            )
          }
        }}
      />
    </>
  )
}
