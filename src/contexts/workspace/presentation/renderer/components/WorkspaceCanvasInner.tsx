import { useRef } from 'react'
import { useReactFlow, type Edge, type Node } from '@xyflow/react'
import * as workspaceCanvasHooks from './workspaceCanvas/hooks'
import { CanvasEffects } from './workspaceCanvas/CanvasEffects'
import { CanvasFlowHost } from './workspaceCanvas/CanvasFlowHost'
import { NodesSelectionActiveSync } from './workspaceCanvas/view/NodesSelectionActiveSync'
import { openQuickMenuSettings } from './workspaceCanvas/openQuickMenuSettings'
import type { WorkspaceCanvasInnerProps } from './workspaceCanvas/types'
import { useCanvasCollapseCommands } from './workspaceCanvas/collapse/useCanvasCollapse'
import { WorkspaceCanvasProviders } from './workspaceCanvas/WorkspaceCanvasProviders'
import { useWorkspaceCanvasActionBar } from './workspaceCanvas/hooks/useCanvasActionBarActions'
import { useSelectedNodeLabelColorOverride } from './workspaceCanvas/hooks/useSelectedNodeLabelColor'
import { useCanvasCommitProbe } from './shared/windowCommitProbe'
const readNoCalibration = (): null => null

export function WorkspaceCanvasInner(props: WorkspaceCanvasInnerProps) {
  const {
    workspaceId,
    onShowMessage,
    workspacePath,
    environmentVariables,
    worktreesRoot,
    activeSpaceId,
    onOpenSpaceContextMenu,
    shortcutsEnabled = true,
    agentSettings,
    readAgentSettings,
    terminalDisplayCalibration = null,
    readTerminalDisplayCalibration = readNoCalibration,
    terminalDisplayMetrics,
    onChangePreserveWindowSizesOnArrange,
    isFocusNodeTargetZoomPreviewing = false,
    focusNodeId,
    focusNodeInput,
    focusSpaceId,
    focusSequence,
  } = props
  useCanvasCommitProbe('WorkspaceCanvasInner', props)
  const reactFlow = useReactFlow<Node<import('../types').TerminalNodeData>, Edge>()
  const canvasRef = useRef<HTMLDivElement>(null)
  const nodePublishers = workspaceCanvasHooks.useWorkspaceCanvasNodePublishers({ workspaceId })
  // prettier-ignore
  const nodeStore = workspaceCanvasHooks.useWorkspaceCanvasNodesStore({
    workspaceId,
    workspacePath,
    onShowMessage,
    standardWindowSizeBucket: agentSettings.standardWindowSizeBucket,
    browserDefaultMode: agentSettings.browserDefaultMode,
    readAgentSettings,
  })
  const nodeDragSession = workspaceCanvasHooks.useWorkspaceCanvasNodeDragSession({ workspaceId })
  // prettier-ignore
  const { updateSpaceDirectory, getSpaceBlockingNodes, closeNodesById } = workspaceCanvasHooks.useWorkspaceCanvasSpaceDirectoryOps({ workspacePath, closeNode: nodeStore.closeNode })
  const spacesApi = workspaceCanvasHooks.useWorkspaceCanvasSpaces({
    workspaceId,
    activeSpaceId,
    workspacePath,
    focusNodeTargetZoom: agentSettings.focusNodeTargetZoom,
    standardWindowSizeBucket: agentSettings.standardWindowSizeBucket,
    reactFlow,
    onShowMessage,
  })
  const { handleSpaceDragHandlePointerDown } = workspaceCanvasHooks.useWorkspaceCanvasSpaceDrag({
    workspaceId,
    reactFlow,
  })
  const {
    finalizeDraggedNodeDrop,
    handleNodeDragStart,
    handleSelectionDragStart,
    handleNodeDragStop,
    handleSelectionDragStop,
    spaceWorktreeMismatchDropWarning,
    cancelSpaceWorktreeMismatchDropWarning,
    continueSpaceWorktreeMismatchDropWarning,
  } = workspaceCanvasHooks.useWorkspaceCanvasSpaceOwnership({
    workspaceId,
    workspacePath,
    reactFlow,
    nodeDragSession,
    onShowMessage,
    hideWorktreeMismatchDropWarning: agentSettings.hideWorktreeMismatchDropWarning === true,
  })
  const agentSupport = workspaceCanvasHooks.useWorkspaceCanvasAgentSupport({
    bumpAgentLaunchToken: nodeStore.bumpAgentLaunchToken,
    isAgentLaunchTokenCurrent: nodeStore.isAgentLaunchTokenCurrent,
    readAgentSettings,
    readTerminalDisplayCalibration,
    workspaceId,
    workspacePath,
    environmentVariables,
    onShowMessage,
    createNodeForSession: nodeStore.createNodeForSession,
  })
  const taskUi = workspaceCanvasHooks.useWorkspaceCanvasTaskUi({
    agentTaskTagOptions: agentSettings.taskTagOptions,
    readAgentSettings,
    readTerminalDisplayCalibration,
    createNodeForSession: nodeStore.createNodeForSession,
    buildAgentNodeTitle: agentSupport.buildAgentNodeTitle,
    launchAgentInNode: agentSupport.launchAgentInNode,
    workspaceId,
    workspacePath,
    environmentVariables,
    standardWindowSizeBucket: agentSettings.standardWindowSizeBucket,
    createTaskNode: nodeStore.createTaskNode,
    closeNode: nodeStore.closeNode,
  })
  // prettier-ignore
  const { runRole, ...roleUiProps } = workspaceCanvasHooks.useWorkspaceCanvasRoleUi({ workspaceId, workspacePath, environmentVariables, agentSettings, readAgentSettings, nodeStore, agentSupport, onShowMessage })
  // prettier-ignore
  const inputMode = workspaceCanvasHooks.useWorkspaceCanvasInputMode({ workspaceId, canvasInputModeSetting: agentSettings.canvasInputMode, canvasWheelBehaviorSetting: agentSettings.canvasWheelBehavior, canvasWheelZoomModifierSetting: agentSettings.canvasWheelZoomModifier, canvasRef, reactFlow })
  // The collapse actions plan from the store and the document when they run; the provider below
  // subscribes to both and builds the context from them.
  // prettier-ignore
  const collapse = useCanvasCollapseCommands({ workspaceId, canvasRef, reactFlow, focusNodeTargetZoom: agentSettings.focusNodeTargetZoom, nodeExpandBehavior: agentSettings.nodeExpandBehavior })
  // prettier-ignore
  const { convertSelectedNoteToTask, convertNoteToTask } = workspaceCanvasHooks.useWorkspaceCanvasNoteToTaskConversion({ onShowMessage, readAgentSettings })
  const { arrangeAll, arrangeCanvas, arrangeInSpace } =
    workspaceCanvasHooks.useWorkspaceCanvasArrange({ reactFlow, readAgentSettings, onShowMessage })
  const {
    clearNodeSelection,
    handleNodeClick,
    handleSelectionContextMenu,
    handleNodeContextMenu,
    handlePaneContextMenu,
    handleCanvasPointerDownCapture,
    handleCanvasPointerMoveCapture,
    handleCanvasPointerUpCapture,
    handleCanvasDoubleClickCapture,
    handlePaneClick,
    createTerminalNode,
    createTerminalNodeAtFlowPoint,
    createNoteNodeAtFlowPoint,
    createWebsiteNodeAtFlowPoint,
    createNoteNodeFromContextMenu,
    createWebsiteNodeFromContextMenu,
    runQuickCommand,
    insertQuickPhrase,
    handleCanvasPaste,
    handleCanvasDragOver,
    handleCanvasDrop,
  } = workspaceCanvasHooks.useWorkspaceCanvasInteractions({
    canvasRef,
    isTrackpadCanvasMode: inputMode.isTrackpadCanvasMode,
    focusNodeOnClick: agentSettings.focusNodeOnClick,
    focusNodeTargetZoom: agentSettings.focusNodeTargetZoom,
    websiteWindowsEnabled: agentSettings.websiteWindowPolicy.enabled,
    websiteWindowPasteEnabled: agentSettings.experimentalWebsiteWindowPasteEnabled,
    reactFlow,
    workspaceId,
    workspacePath,
    environmentVariables,
    defaultTerminalProfileId: agentSettings.defaultTerminalProfileId,
    terminalFontSize: agentSettings.terminalFontSize,
    terminalDisplayMetrics,
    standardWindowSizeBucket: agentSettings.standardWindowSizeBucket,
    browserDefaultMode: agentSettings.browserDefaultMode,
    createNodeForSession: nodeStore.createNodeForSession,
    createNoteNode: nodeStore.createNoteNode,
    onShowMessage,
    createImageNode: nodeStore.createImageNode,
    createWebsiteNode: nodeStore.createWebsiteNode,
  })
  const selectNode = workspaceCanvasHooks.useWorkspaceCanvasSelectNode()
  // Made here, not in the runtime bindings: the terminal commands need it, and the commands are
  // composed before the runtime integrations.
  const copyAgentLastMessage = workspaceCanvasHooks.useWorkspaceCanvasAgentLastMessageCopy({
    onShowMessage,
  })
  const commands = workspaceCanvasHooks.useComposedCanvasNodeCommands({
    reactFlow,
    readAgentSettings,
    selectNode,
    clearNodeSelection,
    requestNodeClose: taskUi.requestNodeClose,
    requestNodeDelete: taskUi.requestNodeDelete,
    resizeNode: nodeStore.resizeNode,
    setNodeLabelColorOverride: nodeStore.setNodeLabelColorOverride,
    updateScrollback: nodeStore.updateNodeScrollback,
    recordCommandRun: nodeStore.updateTerminalTitle,
    clearAgentOverlay: nodeStore.clearTerminalAgentOverlay,
    renameTerminalTitle: nodeStore.renameTerminalTitle,
    copyLastAgentMessage: copyAgentLastMessage,
    reloadAgentSession: agentSupport.reloadAgentNode,
    listAgentSessions: agentSupport.listAgentSessionsForNode,
    switchAgentSession: agentSupport.switchAgentNodeSession,
    updateNoteText: nodeStore.updateNoteText,
    renameNoteTitle: nodeStore.renameNoteTitle,
    convertNoteToTask,
    updateWebsiteUrl: nodeStore.updateWebsiteUrl,
    setWebsitePinned: nodeStore.setWebsitePinned,
    setWebsiteSession: nodeStore.setWebsiteSession,
    setWebsiteMode: nodeStore.setWebsiteMode,
    setWebsiteFullscreen: nodeStore.setWebsiteFullscreen,
    updateRoleInput: nodeStore.updateRoleInput,
    updateRoleProvider: nodeStore.updateRoleProvider,
    runRole,
    runTaskAgent: taskUi.runTaskAgent,
    resumeTaskAgentSession: taskUi.resumeTaskAgentSession,
    removeTaskAgentSessionRecord: taskUi.removeTaskAgentSessionRecord,
    openTaskEditor: taskUi.openTaskEditor,
    updateTaskTitle: taskUi.quickUpdateTaskTitle,
    updateTaskRequirement: taskUi.quickUpdateTaskRequirement,
    updateTaskStatus: taskUi.updateTaskStatus,
  })
  const { nodeTypes, nodeTypesParameters } =
    workspaceCanvasHooks.useWorkspaceCanvasComposedNodeTypes({
      workspacePath,
      onShowMessage,
      agentSettings,
      commands,
    })
  const actionBarActions = useWorkspaceCanvasActionBar({
    canvasRef,
    reactFlow,
    createAgentAtPoint: agentSupport.launchAgentAtFlowPosition,
    createTerminalAtPoint: createTerminalNodeAtFlowPoint,
    createNoteAtPoint: createNoteNodeAtFlowPoint,
    createTaskAtPoint: taskUi.createTaskAtPoint,
    createWebsiteAtPoint: createWebsiteNodeAtFlowPoint,
    createSpaceAtPoint: spacesApi.createEmptySpaceAtPoint,
    createPluginAtPoint: (anchor, pluginId) => {
      nodeStore.createPluginNode(anchor, pluginId)
    },
  })
  const createPluginNodeFromContextMenu = workspaceCanvasHooks.useWorkspaceCanvasPluginEntry({
    createPluginNode: nodeStore.createPluginNode,
  })
  workspaceCanvasHooks.useWorkspaceCanvasShortcutActions({
    closeNode: taskUi.requestNodeClose,
    enabled: shortcutsEnabled,
    workspaceId,
    activeSpaceId,
    agentSettings,
    workspacePath,
    environmentVariables,
    canvasRef,
    reactFlow,
    nodeCreation: nodeStore,
    createSpaceFromSelectedNodes: spacesApi.createSpaceFromSelectedNodes,
    launchAgentAtFlowPosition: agentSupport.launchAgentAtFlowPosition,
    activateSpace: spacesApi.activateSpace,
    setActiveSpaceIdFromNodeNavigation: spacesApi.setActiveSpaceIdFromNodeNavigation,
    clearNodeSelection,
    onShowMessage,
    terminalDisplayMetrics,
  })
  const { applyChanges, abortDragIfGrabbedWindowGone } =
    workspaceCanvasHooks.useWorkspaceCanvasApplyNodeChanges({
      onNodesChange: nodePublishers.publishLiveNodesChange,
      onNodesCommit: nodePublishers.commitNodesChange,
      onNodesRelease: nodePublishers.commitNodesRelease,
      clearAgentLaunchToken: nodeStore.clearAgentLaunchToken,
      normalizePosition: nodeStore.normalizePosition,
      applyPendingScrollbacks: nodeStore.applyPendingScrollbacks,
      nodeDragSession,
    })
  const spaceUi = workspaceCanvasHooks.useWorkspaceCanvasSpaceUi({
    workspacePath,
    handlePaneClick,
    handlePaneContextMenu,
    handleNodeContextMenu,
    handleSelectionContextMenu,
  })
  // prettier-ignore
  const spaceExplorer = workspaceCanvasHooks.useWorkspaceCanvasSpaceExplorer({ workspaceId, canvasRef, reactFlow, nodeDragSession, finalizeDraggedNodeDrop, createDocumentNode: nodeStore.createDocumentNode, createImageNode: nodeStore.createImageNode, expandNode: collapse.expandNode, standardWindowSizeBucket: agentSettings.standardWindowSizeBucket })
  const setSelectedNodeLabelColorOverride = useSelectedNodeLabelColorOverride(
    nodeStore.setNodeLabelColorOverride,
  )
  return (
    <WorkspaceCanvasProviders
      nodeTypesParameters={nodeTypesParameters}
      collapse={collapse}
      openSpaceExplorer={spaceExplorer.openSpaceExplorer}
      openExplorerSpaceId={spaceExplorer.openExplorerSpaceId}
      workspaceId={workspaceId}
      workspacePath={workspacePath}
      nodeStore={nodeStore}
      onShowMessage={onShowMessage}
    >
      <NodesSelectionActiveSync />
      <CanvasFlowHost
        workspaceId={workspaceId}
        terminalFontSize={agentSettings.terminalFontSize}
        terminalFontFamily={agentSettings.terminalFontFamily}
        terminalBackground={agentSettings.terminalBackground}
        terminalDisplayCalibration={terminalDisplayCalibration}
        canvasRef={canvasRef}
        resolvedCanvasInputMode={inputMode.resolvedCanvasInputMode}
        isCanvasWheelGestureCaptureActive={inputMode.isCanvasWheelGestureCaptureActive}
        {...spaceUi}
        {...spaceExplorer}
        handleCanvasPointerDownCapture={handleCanvasPointerDownCapture}
        handleCanvasPointerMoveCapture={handleCanvasPointerMoveCapture}
        handleCanvasPointerUpCapture={handleCanvasPointerUpCapture}
        handleCanvasDoubleClickCapture={handleCanvasDoubleClickCapture}
        handleCanvasWheelCapture={inputMode.handleCanvasWheelCapture}
        handleCanvasPaste={handleCanvasPaste}
        handleCanvasDragOver={handleCanvasDragOver}
        handleCanvasDrop={handleCanvasDrop}
        {...actionBarActions}
        nodeTypes={nodeTypes}
        onNodesChange={applyChanges}
        onNodeClick={handleNodeClick}
        onNodeDragStart={handleNodeDragStart}
        onSelectionDragStart={handleSelectionDragStart}
        onNodeDragStop={handleNodeDragStop}
        onSelectionDragStop={handleSelectionDragStop}
        isTrackpadCanvasMode={inputMode.isTrackpadCanvasMode}
        useManualCanvasWheelGestures={inputMode.useManualCanvasWheelGestures}
        handleSpaceDragHandlePointerDown={handleSpaceDragHandlePointerDown}
        commitSpaceRename={spacesApi.commitSpaceRename}
        activateSpaceTitle={spacesApi.activateSpaceTitle}
        setSpaceLabelColor={spacesApi.setSpaceLabelColor}
        activateSpace={spacesApi.activateSpace}
        activateAllSpaces={spacesApi.activateAllSpaces}
        onOpenSpaceContextMenu={onOpenSpaceContextMenu}
        createTerminalNode={createTerminalNode}
        createNoteNodeFromContextMenu={createNoteNodeFromContextMenu}
        createWebsiteNodeFromContextMenu={createWebsiteNodeFromContextMenu}
        createPluginNodeFromContextMenu={createPluginNodeFromContextMenu}
        arrangeAll={arrangeAll}
        arrangeCanvas={arrangeCanvas}
        arrangeInSpace={arrangeInSpace}
        createTaskFromContextMenu={taskUi.createTaskFromContextMenu}
        openAgentLauncher={agentSupport.openAgentLauncher}
        openAgentLauncherForProvider={agentSupport.openAgentLauncherForProvider}
        runQuickCommand={runQuickCommand}
        insertQuickPhrase={insertQuickPhrase}
        openQuickMenuSettings={openQuickMenuSettings}
        createSpaceFromSelectedNodes={spacesApi.createSpaceFromSelectedNodes}
        createSpaceFromNodeDirectory={spacesApi.createSpaceFromNodeDirectory}
        createChildSpaceInParent={spacesApi.createChildSpaceInParent}
        createEmptySpaceAtPoint={spacesApi.createEmptySpaceAtPoint}
        confirmSpaceTargetMountPicker={spacesApi.confirmSpaceTargetMountPicker}
        cancelSpaceTargetMountPicker={spacesApi.cancelSpaceTargetMountPicker}
        clearNodeSelection={clearNodeSelection}
        convertSelectedNoteToTask={convertSelectedNoteToTask}
        setSelectedNodeLabelColorOverride={setSelectedNodeLabelColorOverride}
        taskTagOptions={taskUi.taskTagOptions}
        closeTaskEditor={taskUi.closeTaskEditor}
        generateTaskEditorTitle={taskUi.generateTaskEditorTitle}
        saveTaskEdits={taskUi.saveTaskEdits}
        confirmNodeDelete={taskUi.confirmNodeDelete}
        spaceWorktreeMismatchDropWarning={spaceWorktreeMismatchDropWarning}
        cancelSpaceWorktreeMismatchDropWarning={cancelSpaceWorktreeMismatchDropWarning}
        continueSpaceWorktreeMismatchDropWarning={continueSpaceWorktreeMismatchDropWarning}
        agentSettings={agentSettings}
        onChangePreserveWindowSizesOnArrange={onChangePreserveWindowSizesOnArrange}
        workspacePath={workspacePath}
        worktreesRoot={worktreesRoot}
        onShowMessage={onShowMessage}
        updateSpaceDirectory={updateSpaceDirectory}
        getSpaceBlockingNodes={getSpaceBlockingNodes}
        closeNodesById={closeNodesById}
        {...roleUiProps}
      />
      <CanvasEffects
        workspaceId={workspaceId}
        canvasRef={canvasRef}
        focusNodeTargetZoom={agentSettings.focusNodeTargetZoom}
        isFocusNodeTargetZoomPreviewing={isFocusNodeTargetZoomPreviewing}
        focusNodeId={focusNodeId}
        focusNodeInput={focusNodeInput}
        focusSpaceId={focusSpaceId}
        focusSequence={focusSequence}
        expandNode={collapse.expandNode}
        focusSpaceInViewport={spacesApi.focusSpaceInViewport}
        requestNodeDelete={taskUi.requestNodeDelete}
        listAgentSessions={agentSupport.listAgentSessionsForNode}
        abortDragIfGrabbedWindowGone={abortDragIfGrabbedWindowGone}
        openExplorerSpaceId={spaceExplorer.openExplorerSpaceId}
        closeSpaceExplorer={spaceExplorer.closeSpaceExplorer}
      />
    </WorkspaceCanvasProviders>
  )
}
