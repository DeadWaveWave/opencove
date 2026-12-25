import { useMemo } from 'react'
import type { WorkspaceCanvasProps } from '../types'
import type {
  CanvasAgentCommands,
  CanvasArrangeCommands,
  CanvasCameraCommands,
  CanvasCommands,
  CanvasCreateCommands,
  CanvasDropCommands,
  CanvasExplorerCommands,
  CanvasRoleActionCommands,
  CanvasSelectionCommands,
  CanvasShellCommands,
  CanvasSpaceCommands,
  CanvasTaskWindowCommands,
  CanvasWorktreeCommands,
} from '../canvasCommands'
import { useReadCanvasSelection } from '../../../store/canvasStoreContext'
import { openQuickMenuSettings } from '../openQuickMenuSettings'
import type { useWorkspaceCanvasActionBar } from './useCanvasActionBarActions'
import type { useWorkspaceCanvasAgentSupport } from './useCanvasAgentSupport'
import type { useWorkspaceCanvasArrange } from './useArrange'
import type { useWorkspaceCanvasInteractions } from './useInteractions'
import type { useWorkspaceCanvasNoteToTaskConversion } from './useNoteToTaskConversion'
import type { useWorkspaceCanvasRoleActions } from './useRoleActions'
import type { useWorkspaceCanvasSpaceDirectoryOps } from './useSpaceDirectoryOps'
import type { useWorkspaceCanvasSpaceDrag } from './useSpaceDrag'
import type { useWorkspaceCanvasSpaceOwnership } from './useSpaceOwnership'
import type { useWorkspaceCanvasSpaces } from './useSpaces'
import type { useWorkspaceCanvasSpaceUi } from './useSpaceUi'
import type { useWorkspaceCanvasTaskUi } from './useCanvasTaskUi'
import type { WorkspaceCanvasSpaceExplorerResult } from './useSpaceExplorer.types'
import type { UseWorkspaceCanvasNodesStoreResult } from './useNodesStore.types'
import { useSelectionLabelColor } from './useSelectionLabelColor'

type Result<Hook extends (...args: never[]) => unknown> = ReturnType<Hook>

/**
 * What the canvas commands are made of: the functions of the feature hooks, each source naming
 * what it supplies (`Pick`), so a command that is added shows which hook owns it. The object that
 * `WorkspaceCanvasInner` passes is the hook's result; only the picked functions are read.
 */
export interface CanvasCommandSources {
  actionBar: Pick<
    Result<typeof useWorkspaceCanvasActionBar>,
    | 'createNodeAtViewportCenter'
    | 'createNodeAtPoint'
    | 'clearActionBarTransientUi'
    | 'resolveDropTargetLabel'
  >
  interactions: Pick<
    Result<typeof useWorkspaceCanvasInteractions>,
    | 'clearNodeSelection'
    | 'toggleNodeSelection'
    | 'createTerminalNode'
    | 'createNoteNodeFromContextMenu'
    | 'createWebsiteNodeFromContextMenu'
    | 'runQuickCommand'
    | 'insertQuickPhrase'
  >
  createPluginNodeFromContextMenu: CanvasCreateCommands['pluginFromMenu']
  nodeStore: Pick<
    UseWorkspaceCanvasNodesStoreResult,
    'createNodeForSession' | 'createNoteNode' | 'setNodeLabelColorOverride'
  >
  agentSupport: Pick<
    Result<typeof useWorkspaceCanvasAgentSupport>,
    'openAgentLauncher' | 'openAgentLauncherForProvider' | 'launchAgentAtFlowPosition'
  >
  roleActions: Pick<
    Result<typeof useWorkspaceCanvasRoleActions>,
    | 'openRoleCreator'
    | 'runProjectRoleFromContextMenu'
    | 'openRoleEditor'
    | 'deleteProjectRole'
    | 'closeRoleCreator'
    | 'createRole'
    | 'createRoleFromTemplate'
  >
  arrange: Pick<
    Result<typeof useWorkspaceCanvasArrange>,
    'arrangeAll' | 'arrangeCanvas' | 'arrangeInSpace' | 'arrangeSelection'
  >
  /** Already a family: the hook makes the commands and nothing else. */
  camera: CanvasCameraCommands
  spacesApi: Pick<
    Result<typeof useWorkspaceCanvasSpaces>,
    | 'createSpaceFromSelectedNodes'
    | 'createSpaceFromNodeDirectory'
    | 'createChildSpaceInParent'
    | 'createEmptySpaceAtPoint'
    | 'confirmSpaceTargetMountPicker'
    | 'cancelSpaceTargetMountPicker'
    | 'activateSpace'
    | 'activateAllSpaces'
    | 'setActiveSpaceIdFromNodeNavigation'
    | 'commitSpaceRename'
    | 'startSpaceRename'
    | 'focusSpaceInViewport'
    | 'setSpaceLabelColor'
  >
  spaceDrag: Pick<Result<typeof useWorkspaceCanvasSpaceDrag>, 'handleSpaceDragHandlePointerDown'>
  spaceUi: Pick<
    Result<typeof useWorkspaceCanvasSpaceUi>,
    | 'openSpaceActionMenu'
    | 'copySpacePath'
    | 'openSpacePath'
    | 'openSpaceCreateWorktree'
    | 'openSpaceArchive'
    | 'closeSpaceWorktree'
    | 'setSpaceWorktreeOperationPhase'
  >
  directoryOps: Pick<
    Result<typeof useWorkspaceCanvasSpaceDirectoryOps>,
    'updateSpaceDirectory' | 'getSpaceBlockingNodes' | 'closeNodesById'
  >
  explorer: Pick<
    WorkspaceCanvasSpaceExplorerResult,
    | 'toggleSpaceExplorer'
    | 'closeSpaceExplorer'
    | 'setExplorerClipboard'
    | 'findBlockingOpenDocument'
    | 'previewFileInSpace'
    | 'openFileInSpace'
    | 'dismissQuickPreview'
    | 'materializeQuickPreview'
    | 'beginQuickPreviewDrag'
  >
  noteToTask: Pick<
    Result<typeof useWorkspaceCanvasNoteToTaskConversion>,
    'convertSelectedNoteToTask'
  >
  taskUi: Pick<
    Result<typeof useWorkspaceCanvasTaskUi>,
    | 'createTaskFromContextMenu'
    | 'closeTaskEditor'
    | 'generateTaskEditorTitle'
    | 'saveTaskEdits'
    | 'confirmNodeDelete'
    | 'requestNodeDelete'
  >
  ownership: Pick<
    Result<typeof useWorkspaceCanvasSpaceOwnership>,
    'cancelSpaceWorktreeMismatchDropWarning' | 'continueSpaceWorktreeMismatchDropWarning'
  >
  /** What the host passes: the shell's callbacks, which write no workspace. */
  shell: Pick<
    WorkspaceCanvasProps,
    'onShowMessage' | 'onOpenSpaceContextMenu' | 'onChangePreserveWindowSizesOnArrange'
  >
}

/**
 * Composes the canvas commands (S9 of #647) from the functions of the feature hooks. Each family is
 * memoised on its functions and the whole object on its families, as the node commands are (S7), so
 * a leaf that reads a family renders again only when one of its commands is made again: with the
 * workspace, its path or environment, or the language. A document write, a selection change, a
 * drag frame, an equal-props render or React Flow initializing its viewport is not one of them.
 * Nothing here closes over the document, the selection, the app settings or a window: each
 * implementation reads its owner when it runs.
 */
export function useComposedCanvasCommands({
  actionBar: {
    createNodeAtViewportCenter,
    createNodeAtPoint,
    clearActionBarTransientUi,
    resolveDropTargetLabel,
  },
  interactions: {
    clearNodeSelection,
    toggleNodeSelection,
    createTerminalNode,
    createNoteNodeFromContextMenu,
    createWebsiteNodeFromContextMenu,
    runQuickCommand,
    insertQuickPhrase,
  },
  createPluginNodeFromContextMenu,
  nodeStore: { createNodeForSession, createNoteNode, setNodeLabelColorOverride },
  agentSupport: { openAgentLauncher, openAgentLauncherForProvider, launchAgentAtFlowPosition },
  roleActions: {
    openRoleCreator,
    runProjectRoleFromContextMenu,
    openRoleEditor,
    deleteProjectRole,
    closeRoleCreator,
    createRole,
    createRoleFromTemplate,
  },
  arrange: { arrangeAll, arrangeCanvas, arrangeInSpace, arrangeSelection },
  camera,
  spacesApi: {
    createSpaceFromSelectedNodes,
    createSpaceFromNodeDirectory,
    createChildSpaceInParent,
    createEmptySpaceAtPoint,
    confirmSpaceTargetMountPicker,
    cancelSpaceTargetMountPicker,
    activateSpace,
    activateAllSpaces,
    setActiveSpaceIdFromNodeNavigation,
    commitSpaceRename,
    startSpaceRename,
    focusSpaceInViewport,
    setSpaceLabelColor,
  },
  spaceDrag: { handleSpaceDragHandlePointerDown },
  spaceUi: {
    openSpaceActionMenu,
    copySpacePath,
    openSpacePath,
    openSpaceCreateWorktree,
    openSpaceArchive,
    closeSpaceWorktree,
    setSpaceWorktreeOperationPhase,
  },
  directoryOps: { updateSpaceDirectory, getSpaceBlockingNodes, closeNodesById },
  explorer: {
    toggleSpaceExplorer,
    closeSpaceExplorer,
    setExplorerClipboard,
    findBlockingOpenDocument,
    previewFileInSpace,
    openFileInSpace,
    dismissQuickPreview,
    materializeQuickPreview,
    beginQuickPreviewDrag,
  },
  noteToTask: { convertSelectedNoteToTask },
  taskUi: {
    createTaskFromContextMenu,
    closeTaskEditor,
    generateTaskEditorTitle,
    saveTaskEdits,
    confirmNodeDelete,
    requestNodeDelete,
  },
  ownership: { cancelSpaceWorktreeMismatchDropWarning, continueSpaceWorktreeMismatchDropWarning },
  shell: { onShowMessage, onOpenSpaceContextMenu, onChangePreserveWindowSizesOnArrange },
}: CanvasCommandSources): CanvasCommands {
  const readSelection = useReadCanvasSelection()
  const setLabelColorOverride = useSelectionLabelColor(
    setNodeLabelColorOverride,
    setSpaceLabelColor,
  )

  const create = useMemo<CanvasCreateCommands>(
    () => ({
      atViewportCenter: createNodeAtViewportCenter,
      atPoint: createNodeAtPoint,
      clearTransientUi: clearActionBarTransientUi,
      resolveDropTargetLabel,
      terminalFromMenu: createTerminalNode,
      noteFromMenu: createNoteNodeFromContextMenu,
      websiteFromMenu: createWebsiteNodeFromContextMenu,
      pluginFromMenu: createPluginNodeFromContextMenu,
      taskFromMenu: createTaskFromContextMenu,
      runQuickCommand,
      insertQuickPhrase,
      openQuickMenuSettings,
      createNodeForSession,
      createNoteNode,
    }),
    [
      clearActionBarTransientUi,
      createNodeAtPoint,
      createNodeAtViewportCenter,
      createNodeForSession,
      createNoteNode,
      createNoteNodeFromContextMenu,
      createPluginNodeFromContextMenu,
      createTaskFromContextMenu,
      createTerminalNode,
      createWebsiteNodeFromContextMenu,
      insertQuickPhrase,
      resolveDropTargetLabel,
      runQuickCommand,
    ],
  )
  const agents = useMemo<CanvasAgentCommands>(
    () => ({
      openLauncher: openAgentLauncher,
      openLauncherForProvider: openAgentLauncherForProvider,
      launchAtFlowPosition: launchAgentAtFlowPosition,
    }),
    [launchAgentAtFlowPosition, openAgentLauncher, openAgentLauncherForProvider],
  )
  const roles = useMemo<CanvasRoleActionCommands>(
    () => ({
      openCreator: openRoleCreator,
      runFromMenu: runProjectRoleFromContextMenu,
      openEditor: openRoleEditor,
      deleteRole: deleteProjectRole,
      closeCreator: closeRoleCreator,
      create: createRole,
      createFromTemplate: createRoleFromTemplate,
    }),
    [
      closeRoleCreator,
      createRole,
      createRoleFromTemplate,
      deleteProjectRole,
      openRoleCreator,
      openRoleEditor,
      runProjectRoleFromContextMenu,
    ],
  )
  const arrangeCommands = useMemo<CanvasArrangeCommands>(
    () => ({
      all: arrangeAll,
      canvas: arrangeCanvas,
      inSpace: arrangeInSpace,
      selection: arrangeSelection,
      setPreserveSizes: onChangePreserveWindowSizesOnArrange,
    }),
    [
      arrangeAll,
      arrangeCanvas,
      arrangeInSpace,
      arrangeSelection,
      onChangePreserveWindowSizesOnArrange,
    ],
  )
  const spaces = useMemo<CanvasSpaceCommands>(
    () => ({
      createFromSelection: createSpaceFromSelectedNodes,
      createFromDirectory: createSpaceFromNodeDirectory,
      createChild: createChildSpaceInParent,
      createEmptyAtPoint: createEmptySpaceAtPoint,
      confirmMountPicker: confirmSpaceTargetMountPicker,
      cancelMountPicker: cancelSpaceTargetMountPicker,
      activate: activateSpace,
      activateAll: activateAllSpaces,
      setActiveFromNavigation: setActiveSpaceIdFromNodeNavigation,
      commitRename: commitSpaceRename,
      startRename: startSpaceRename,
      focusInViewport: focusSpaceInViewport,
      setLabelColor: setSpaceLabelColor,
      dragHandlePointerDown: handleSpaceDragHandlePointerDown,
      openActionMenu: openSpaceActionMenu,
      copyPath: copySpacePath,
      openPath: openSpacePath,
      openContextMenu: onOpenSpaceContextMenu,
    }),
    [
      activateAllSpaces,
      activateSpace,
      cancelSpaceTargetMountPicker,
      commitSpaceRename,
      confirmSpaceTargetMountPicker,
      copySpacePath,
      createChildSpaceInParent,
      createEmptySpaceAtPoint,
      createSpaceFromNodeDirectory,
      createSpaceFromSelectedNodes,
      focusSpaceInViewport,
      handleSpaceDragHandlePointerDown,
      onOpenSpaceContextMenu,
      openSpaceActionMenu,
      openSpacePath,
      setActiveSpaceIdFromNodeNavigation,
      setSpaceLabelColor,
      startSpaceRename,
    ],
  )
  const worktrees = useMemo<CanvasWorktreeCommands>(
    () => ({
      openCreate: openSpaceCreateWorktree,
      openArchive: openSpaceArchive,
      close: closeSpaceWorktree,
      setPhase: setSpaceWorktreeOperationPhase,
      updateDirectory: updateSpaceDirectory,
      getBlockingNodes: getSpaceBlockingNodes,
      closeNodes: closeNodesById,
    }),
    [
      closeNodesById,
      closeSpaceWorktree,
      getSpaceBlockingNodes,
      openSpaceArchive,
      openSpaceCreateWorktree,
      setSpaceWorktreeOperationPhase,
      updateSpaceDirectory,
    ],
  )
  const explorerCommands = useMemo<CanvasExplorerCommands>(
    () => ({
      toggle: toggleSpaceExplorer,
      close: closeSpaceExplorer,
      setClipboard: setExplorerClipboard,
      findBlockingOpenDocument,
      preview: previewFileInSpace,
      open: openFileInSpace,
      dismissQuickPreview,
      materializeQuickPreview,
      beginQuickPreviewDrag,
    }),
    [
      beginQuickPreviewDrag,
      closeSpaceExplorer,
      dismissQuickPreview,
      findBlockingOpenDocument,
      materializeQuickPreview,
      openFileInSpace,
      previewFileInSpace,
      setExplorerClipboard,
      toggleSpaceExplorer,
    ],
  )
  const selection = useMemo<CanvasSelectionCommands>(
    () => ({
      clear: clearNodeSelection,
      toggleWindow: toggleNodeSelection,
      convertSelectedNote: convertSelectedNoteToTask,
      setLabelColorOverride,
      requestClose: () => requestNodeDelete(readSelection().nodeIds),
    }),
    [
      clearNodeSelection,
      convertSelectedNoteToTask,
      readSelection,
      requestNodeDelete,
      setLabelColorOverride,
      toggleNodeSelection,
    ],
  )
  const tasks = useMemo<CanvasTaskWindowCommands>(
    () => ({
      closeEditor: closeTaskEditor,
      generateEditorTitle: generateTaskEditorTitle,
      saveEdits: saveTaskEdits,
      confirmDelete: confirmNodeDelete,
    }),
    [closeTaskEditor, confirmNodeDelete, generateTaskEditorTitle, saveTaskEdits],
  )
  const drops = useMemo<CanvasDropCommands>(
    () => ({
      cancelWorktreeMismatch: cancelSpaceWorktreeMismatchDropWarning,
      continueWorktreeMismatch: continueSpaceWorktreeMismatchDropWarning,
    }),
    [cancelSpaceWorktreeMismatchDropWarning, continueSpaceWorktreeMismatchDropWarning],
  )
  const shell = useMemo<CanvasShellCommands>(
    () => ({ showMessage: onShowMessage }),
    [onShowMessage],
  )

  return useMemo(
    () => ({
      create,
      agents,
      roles,
      arrange: arrangeCommands,
      camera,
      spaces,
      worktrees,
      explorer: explorerCommands,
      selection,
      tasks,
      drops,
      shell,
    }),
    [
      agents,
      arrangeCommands,
      camera,
      create,
      drops,
      explorerCommands,
      roles,
      selection,
      shell,
      spaces,
      tasks,
      worktrees,
    ],
  )
}
