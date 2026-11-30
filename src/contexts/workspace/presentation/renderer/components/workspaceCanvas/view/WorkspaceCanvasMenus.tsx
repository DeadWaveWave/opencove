import React from 'react'
import type { WorkspaceCanvasViewProps } from '../WorkspaceCanvasView.types'
import type { CanvasInteractionState } from '../../../store/canvasStore.interaction'
import type { CanvasSelectionState } from '../../../store/canvasStore.selection'
import {
  useCanvasInteraction,
  useCanvasInteractionCommands,
  useCanvasSelection,
  useCanvasUi,
  useCanvasUiCommands,
} from '../../../store/canvasStoreContext'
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

const selectMagneticSnappingEnabled = (interaction: CanvasInteractionState) =>
  interaction.magneticSnappingEnabled

// The one selected window, or none: the menus render for a change of this, not for every
// selection change.
const selectSoleSelectedNodeId = (selection: CanvasSelectionState): string | null =>
  selection.nodeIds.length === 1 ? selection.nodeIds[0] : null

export function WorkspaceCanvasMenus({
  nodes,
  workspacePath,
  createTerminalNode,
  createNoteNodeFromContextMenu,
  createWebsiteNodeFromContextMenu,
  createPluginNodeFromContextMenu,
  createTaskFromContextMenu,
  openRoleCreator,
  openAgentLauncher,
  openAgentLauncherForProvider,
  projectRoles,
  runProjectRoleFromContextMenu,
  openRoleEditor,
  deleteProjectRole,
  runQuickCommand,
  insertQuickPhrase,
  openQuickMenuSettings,
  spaces,
  arrangeAll,
  arrangeCanvas,
  arrangeInSpace,
  createSpaceFromSelectedNodes,
  createSpaceFromNodeDirectory,
  createChildSpaceInParent,
  createEmptySpaceAtPoint,
  clearNodeSelection,
  convertSelectedNoteToTask,
  setSelectedNodeLabelColorOverride,
  setSpaceLabelColor,
  openSpaceCreateWorktree,
  openSpaceArchive,
  copySpacePath,
  openSpacePath,
  agentSettings,
  onChangePreserveWindowSizesOnArrange,
}: Pick<
  WorkspaceCanvasViewProps,
  | 'nodes'
  | 'workspacePath'
  | 'createTerminalNode'
  | 'createNoteNodeFromContextMenu'
  | 'createWebsiteNodeFromContextMenu'
  | 'createPluginNodeFromContextMenu'
  | 'createTaskFromContextMenu'
  | 'openRoleCreator'
  | 'openAgentLauncher'
  | 'openAgentLauncherForProvider'
  | 'projectRoles'
  | 'runProjectRoleFromContextMenu'
  | 'openRoleEditor'
  | 'deleteProjectRole'
  | 'runQuickCommand'
  | 'insertQuickPhrase'
  | 'openQuickMenuSettings'
  | 'spaces'
  | 'arrangeAll'
  | 'arrangeCanvas'
  | 'arrangeInSpace'
  | 'createSpaceFromSelectedNodes'
  | 'createSpaceFromNodeDirectory'
  | 'createChildSpaceInParent'
  | 'createEmptySpaceAtPoint'
  | 'clearNodeSelection'
  | 'convertSelectedNoteToTask'
  | 'setSelectedNodeLabelColorOverride'
  | 'setSpaceLabelColor'
  | 'openSpaceCreateWorktree'
  | 'openSpaceArchive'
  | 'copySpacePath'
  | 'openSpacePath'
  | 'agentSettings'
  | 'onChangePreserveWindowSizesOnArrange'
>): React.JSX.Element {
  // The menus' leaf owns the subscriptions: opening a menu re-renders this component only.
  const contextMenu = useCanvasUi(state => state.contextMenu)
  const spaceActionMenu = useCanvasUi(state => state.spaceActionMenu)
  const ui = useCanvasUiCommands()
  const soleSelectedNodeId = useCanvasSelection(selectSoleSelectedNodeId)
  const magneticSnappingEnabled = useCanvasInteraction(selectMagneticSnappingEnabled)
  const { toggleMagneticSnapping } = useCanvasInteractionCommands()
  const availablePathOpeners = useSpacePathOpeners(spaceActionMenu)
  useWorkspaceCanvasMenuDismissals()

  const { activeMenuSpace, canCreateWorktreeForActiveMenuSpace } = useWorkspaceCanvasSpaceMenuState(
    { spaceActionMenu, spaces, workspacePath },
  )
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
        createTerminalNode={createTerminalNode}
        createNoteNodeFromContextMenu={createNoteNodeFromContextMenu}
        createWebsiteNodeFromContextMenu={createWebsiteNodeFromContextMenu}
        createPluginNodeFromContextMenu={createPluginNodeFromContextMenu}
        websiteWindowsEnabled={agentSettings.websiteWindowPolicy.enabled}
        createTaskFromContextMenu={createTaskFromContextMenu}
        openRoleCreator={openRoleCreator}
        openAgentLauncher={openAgentLauncher}
        agentProviderOrder={agentSettings.agentProviderOrder}
        agentExecutablePathOverrideByProvider={agentSettings.agentExecutablePathOverrideByProvider}
        openAgentLauncherForProvider={openAgentLauncherForProvider}
        projectRoles={projectRoles}
        runProjectRoleFromContextMenu={runProjectRoleFromContextMenu}
        openRoleEditor={openRoleEditor}
        deleteProjectRole={deleteProjectRole}
        quickCommands={agentSettings.quickCommands}
        quickPhrases={agentSettings.quickPhrases}
        runQuickCommand={runQuickCommand}
        insertQuickPhrase={insertQuickPhrase}
        openQuickMenuSettings={openQuickMenuSettings}
        keybindings={agentSettings.keybindings}
        spaces={spaces}
        magneticSnappingEnabled={magneticSnappingEnabled}
        onToggleMagneticSnapping={toggleMagneticSnapping}
        arrangePreserveWindowSizes={arrangePreserveWindowSizes}
        onChangeArrangePreserveWindowSizes={onChangePreserveWindowSizesOnArrange}
        canArrangeAll={canArrangeAll}
        canArrangeCanvas={canArrangeCanvas}
        arrangeAll={arrangeAll}
        arrangeCanvas={arrangeCanvas}
        arrangeInSpace={arrangeInSpace}
        createSpaceFromSelectedNodes={createSpaceFromSelectedNodes}
        createSpaceFromNodeDirectory={createSpaceFromNodeDirectory}
        createChildSpaceInParent={createChildSpaceInParent}
        createEmptySpaceAtPoint={createEmptySpaceAtPoint}
        clearNodeSelection={clearNodeSelection}
        canConvertSelectedNoteToTask={canConvertSelectedNoteToTask}
        isConvertSelectedNoteToTaskDisabled={isConvertSelectedNoteToTaskDisabled}
        convertSelectedNoteToTask={convertSelectedNoteToTask}
        setSelectedNodeLabelColorOverride={setSelectedNodeLabelColorOverride}
      />
      <WorkspaceSpaceActionMenu
        menu={spaceActionMenu}
        availableOpeners={availablePathOpeners}
        canArrange={canArrangeActiveSpace}
        canCreateWorktree={canCreateWorktreeForActiveMenuSpace}
        canArchive={activeMenuSpace !== null}
        currentLabelColor={activeMenuSpace?.labelColor ?? null}
        closeMenu={ui.closeSpaceActionMenu}
        setSpaceLabelColor={setSpaceLabelColor}
        preserveWindowSizes={arrangePreserveWindowSizes}
        onChangePreserveWindowSizes={onChangePreserveWindowSizesOnArrange}
        onArrange={spaceId => arrangeInSpace(spaceId, arrangeStyle)}
        onCreateWorktree={anchor => {
          if (activeMenuSpace) {
            openSpaceCreateWorktree(activeMenuSpace.id, anchor)
          }
        }}
        onArchive={anchor => {
          if (activeMenuSpace) {
            openSpaceArchive(activeMenuSpace.id, anchor)
          }
        }}
        onCopyPath={() => {
          if (activeMenuSpace) {
            return copySpacePath(activeMenuSpace.id)
          }
        }}
        onOpenPath={openerId => {
          if (activeMenuSpace) {
            return openSpacePath(activeMenuSpace.id, openerId)
          }
        }}
      />
    </>
  )
}
