import { useRef } from 'react'
import { useReactFlow, type Edge, type Node } from '@xyflow/react'
import type { TerminalNodeData } from '../types'
import * as hooks from './workspaceCanvas/hooks'
import { CanvasEffects } from './workspaceCanvas/CanvasEffects'
import { CanvasFlowHost } from './workspaceCanvas/CanvasFlowHost'
import { NodesSelectionActiveSync } from './workspaceCanvas/view/NodesSelectionActiveSync'
import type { WorkspaceCanvasInnerProps } from './workspaceCanvas/types'
import { useCanvasCollapseCommands } from './workspaceCanvas/collapse/useCanvasCollapse'
import { WorkspaceCanvasProviders } from './workspaceCanvas/WorkspaceCanvasProviders'
import { useWorkspaceCanvasActionBar } from './workspaceCanvas/hooks/useCanvasActionBarActions'
import { useComposedCanvasCommands } from './workspaceCanvas/hooks/useCanvasCommands'
import { useReadCanvasDocument } from '../store/canvasStoreContext'
import { useCanvasCommitProbe } from './shared/windowCommitProbe'

function readNoCalibration(): null {
  return null
}

/**
 * The composition root of the canvas (S9 of #647). It calls the feature hooks, composes the two
 * command objects (the windows', S7, and the chrome's) and renders the providers, the flow host
 * and the effects. It subscribes to no store and takes no document: it renders for configuration
 * (its props) and for the local state of the hooks it calls, never for a document write, a
 * selection change, a gesture frame or the camera.
 */
export function WorkspaceCanvasInner(props: WorkspaceCanvasInnerProps) {
  const { workspaceId, workspacePath, environmentVariables, worktreesRoot, activeSpaceId } = props
  const { agentSettings, readAgentSettings, onShowMessage, terminalDisplayMetrics } = props
  const { terminalDisplayCalibration = null, readTerminalDisplayCalibration = readNoCalibration } =
    props
  const { shortcutsEnabled = true, isFocusNodeTargetZoomPreviewing = false } = props
  const { standardWindowSizeBucket, focusNodeTargetZoom, browserDefaultMode } = agentSettings
  useCanvasCommitProbe('WorkspaceCanvasInner', props)
  const reactFlow = useReactFlow<Node<TerminalNodeData>, Edge>()
  const canvasRef = useRef<HTMLDivElement>(null)
  const readDocument = useReadCanvasDocument()
  const nodePublishers = hooks.useWorkspaceCanvasNodePublishers({ workspaceId })
  const nodeStore = hooks.useWorkspaceCanvasNodesStore({
    workspaceId,
    workspacePath,
    onShowMessage,
    standardWindowSizeBucket,
    browserDefaultMode,
    readAgentSettings,
  })
  const nodeDragSession = hooks.useWorkspaceCanvasNodeDragSession({ workspaceId })
  const directoryOps = hooks.useWorkspaceCanvasSpaceDirectoryOps({
    workspacePath,
    closeNode: nodeStore.closeNode,
  })
  const spacesApi = hooks.useWorkspaceCanvasSpaces({
    workspaceId,
    activeSpaceId,
    workspacePath,
    focusNodeTargetZoom,
    standardWindowSizeBucket,
    reactFlow,
    onShowMessage,
  })
  const spaceDrag = hooks.useWorkspaceCanvasSpaceDrag({ workspaceId, reactFlow })
  const ownership = hooks.useWorkspaceCanvasSpaceOwnership({
    workspaceId,
    workspacePath,
    reactFlow,
    nodeDragSession,
    onShowMessage,
    hideWorktreeMismatchDropWarning: agentSettings.hideWorktreeMismatchDropWarning,
  })
  // prettier-ignore
  const agentSupport = hooks.useWorkspaceCanvasAgentSupport({ bumpAgentLaunchToken: nodeStore.bumpAgentLaunchToken, isAgentLaunchTokenCurrent: nodeStore.isAgentLaunchTokenCurrent, createNodeForSession: nodeStore.createNodeForSession, readAgentSettings, readTerminalDisplayCalibration, workspaceId, workspacePath, environmentVariables, onShowMessage })
  // prettier-ignore
  const taskUi = hooks.useWorkspaceCanvasTaskUi({ agentTaskTagOptions: agentSettings.taskTagOptions, readAgentSettings, readTerminalDisplayCalibration, createNodeForSession: nodeStore.createNodeForSession, buildAgentNodeTitle: agentSupport.buildAgentNodeTitle, launchAgentInNode: agentSupport.launchAgentInNode, workspaceId, workspacePath, environmentVariables, standardWindowSizeBucket, createTaskNode: nodeStore.createTaskNode, closeNode: nodeStore.closeNode })
  // prettier-ignore
  const roleActions = hooks.useWorkspaceCanvasRoleActions({ workspaceId, workspacePath, environmentVariables, agentSettings, readAgentSettings, readDocument, onShowMessage, standardWindowSizeBucket, createRoleNode: nodeStore.createRoleNode, createNodeForSession: nodeStore.createNodeForSession, updateRoleInput: nodeStore.updateRoleInput, appendRoleRunRecord: nodeStore.appendRoleRunRecord, buildAgentNodeTitle: agentSupport.buildAgentNodeTitle })
  const inputMode = hooks.useWorkspaceCanvasInputMode({
    workspaceId,
    canvasInputModeSetting: agentSettings.canvasInputMode,
    canvasWheelBehaviorSetting: agentSettings.canvasWheelBehavior,
    canvasWheelZoomModifierSetting: agentSettings.canvasWheelZoomModifier,
    canvasRef,
    reactFlow,
  })
  // The collapse actions plan from the store and the document when they run; the provider below
  // subscribes to both and builds the context from them.
  const collapse = useCanvasCollapseCommands({
    workspaceId,
    canvasRef,
    reactFlow,
    focusNodeTargetZoom,
    nodeExpandBehavior: agentSettings.nodeExpandBehavior,
  })
  const noteToTask = hooks.useWorkspaceCanvasNoteToTaskConversion({
    onShowMessage,
    readAgentSettings,
  })
  const arrange = hooks.useWorkspaceCanvasArrange({ reactFlow, readAgentSettings, onShowMessage })
  // prettier-ignore
  const interactions = hooks.useWorkspaceCanvasInteractions({ canvasRef, reactFlow, workspaceId, workspacePath, environmentVariables, onShowMessage, terminalDisplayMetrics, standardWindowSizeBucket, browserDefaultMode, focusNodeTargetZoom, isTrackpadCanvasMode: inputMode.isTrackpadCanvasMode, focusNodeOnClick: agentSettings.focusNodeOnClick, websiteWindowsEnabled: agentSettings.websiteWindowPolicy.enabled, websiteWindowPasteEnabled: agentSettings.experimentalWebsiteWindowPasteEnabled, defaultTerminalProfileId: agentSettings.defaultTerminalProfileId, terminalFontSize: agentSettings.terminalFontSize, createNodeForSession: nodeStore.createNodeForSession, createNoteNode: nodeStore.createNoteNode, createImageNode: nodeStore.createImageNode, createWebsiteNode: nodeStore.createWebsiteNode })
  const selectNode = hooks.useWorkspaceCanvasSelectNode()
  const copyLastAgentMessage = hooks.useWorkspaceCanvasAgentLastMessageCopy({ onShowMessage })
  // prettier-ignore
  const nodeCommands = hooks.useComposedCanvasNodeCommands({
    reactFlow, readAgentSettings, selectNode, copyLastAgentMessage, clearNodeSelection: interactions.clearNodeSelection, requestNodeClose: taskUi.requestNodeClose, requestNodeDelete: taskUi.requestNodeDelete,
    resizeNode: nodeStore.resizeNode, setNodeLabelColorOverride: nodeStore.setNodeLabelColorOverride, updateScrollback: nodeStore.updateNodeScrollback, recordCommandRun: nodeStore.updateTerminalTitle, clearAgentOverlay: nodeStore.clearTerminalAgentOverlay,
    renameTerminalTitle: nodeStore.renameTerminalTitle, reloadAgentSession: agentSupport.reloadAgentNode, listAgentSessions: agentSupport.listAgentSessionsForNode, switchAgentSession: agentSupport.switchAgentNodeSession,
    updateNoteText: nodeStore.updateNoteText, renameNoteTitle: nodeStore.renameNoteTitle, convertNoteToTask: noteToTask.convertNoteToTask, updateWebsiteUrl: nodeStore.updateWebsiteUrl, setWebsitePinned: nodeStore.setWebsitePinned,
    setWebsiteSession: nodeStore.setWebsiteSession, setWebsiteMode: nodeStore.setWebsiteMode, setWebsiteFullscreen: nodeStore.setWebsiteFullscreen, updateRoleInput: nodeStore.updateRoleInput, updateRoleProvider: nodeStore.updateRoleProvider,
    runRole: roleActions.runRole, runTaskAgent: taskUi.runTaskAgent, resumeTaskAgentSession: taskUi.resumeTaskAgentSession, removeTaskAgentSessionRecord: taskUi.removeTaskAgentSessionRecord, openTaskEditor: taskUi.openTaskEditor,
    updateTaskTitle: taskUi.quickUpdateTaskTitle, updateTaskRequirement: taskUi.quickUpdateTaskRequirement, updateTaskStatus: taskUi.updateTaskStatus,
  })
  const { nodeTypes, nodeTypesParameters } = hooks.useWorkspaceCanvasComposedNodeTypes({
    workspacePath,
    onShowMessage,
    agentSettings,
    commands: nodeCommands,
  })
  const actionBar = useWorkspaceCanvasActionBar({
    canvasRef,
    reactFlow,
    createAgentAtPoint: agentSupport.launchAgentAtFlowPosition,
    createTerminalAtPoint: interactions.createTerminalNodeAtFlowPoint,
    createNoteAtPoint: interactions.createNoteNodeAtFlowPoint,
    createTaskAtPoint: taskUi.createTaskAtPoint,
    createWebsiteAtPoint: interactions.createWebsiteNodeAtFlowPoint,
    createSpaceAtPoint: spacesApi.createEmptySpaceAtPoint,
    createPluginNode: nodeStore.createPluginNode,
  })
  const createPluginNodeFromContextMenu = hooks.useWorkspaceCanvasPluginEntry({
    createPluginNode: nodeStore.createPluginNode,
  })
  const changePath = hooks.useWorkspaceCanvasApplyNodeChanges({
    onNodesChange: nodePublishers.publishLiveNodesChange,
    onNodesCommit: nodePublishers.commitNodesChange,
    onNodesRelease: nodePublishers.commitNodesRelease,
    clearAgentLaunchToken: nodeStore.clearAgentLaunchToken,
    normalizePosition: nodeStore.normalizePosition,
    applyPendingScrollbacks: nodeStore.applyPendingScrollbacks,
    nodeDragSession,
  })
  const spaceUi = hooks.useWorkspaceCanvasSpaceUi({
    workspacePath,
    handlePaneClick: interactions.handlePaneClick,
    handlePaneContextMenu: interactions.handlePaneContextMenu,
    handleNodeContextMenu: interactions.handleNodeContextMenu,
    handleSelectionContextMenu: interactions.handleSelectionContextMenu,
  })
  const explorer = hooks.useWorkspaceCanvasSpaceExplorer({
    workspaceId,
    canvasRef,
    reactFlow,
    nodeDragSession,
    finalizeDraggedNodeDrop: ownership.finalizeDraggedNodeDrop,
    createDocumentNode: nodeStore.createDocumentNode,
    createImageNode: nodeStore.createImageNode,
    expandNode: collapse.expandNode,
    standardWindowSizeBucket,
  })
  // prettier-ignore
  const commands = useComposedCanvasCommands({ actionBar, interactions, createPluginNodeFromContextMenu, nodeStore, agentSupport, roleActions, arrange, spacesApi, spaceDrag, spaceUi, directoryOps, explorer, noteToTask, taskUi, ownership, shell: props })
  return (
    <WorkspaceCanvasProviders
      nodeTypesParameters={nodeTypesParameters}
      collapse={collapse}
      commands={commands}
      openSpaceExplorer={explorer.openSpaceExplorer}
      openExplorerSpaceId={explorer.openExplorerSpaceId}
      workspaceId={workspaceId}
      workspacePath={workspacePath}
      createDocumentNode={nodeStore.createDocumentNode}
      createFolderNode={nodeStore.createFolderNode}
      onShowMessage={onShowMessage}
    >
      <NodesSelectionActiveSync />
      <CanvasFlowHost
        workspaceId={workspaceId}
        workspacePath={workspacePath}
        worktreesRoot={worktreesRoot}
        agentSettings={agentSettings}
        terminalFontSize={agentSettings.terminalFontSize}
        terminalFontFamily={agentSettings.terminalFontFamily}
        terminalBackground={agentSettings.terminalBackground}
        terminalDisplayCalibration={terminalDisplayCalibration}
        canvasRef={canvasRef}
        nodeTypes={nodeTypes}
        resolvedCanvasInputMode={inputMode.resolvedCanvasInputMode}
        isCanvasWheelGestureCaptureActive={inputMode.isCanvasWheelGestureCaptureActive}
        isTrackpadCanvasMode={inputMode.isTrackpadCanvasMode}
        useManualCanvasWheelGestures={inputMode.useManualCanvasWheelGestures}
        handleCanvasWheelCapture={inputMode.handleCanvasWheelCapture}
        onCanvasClick={spaceUi.onCanvasClick}
        handleCanvasPointerDownCapture={interactions.handleCanvasPointerDownCapture}
        handleCanvasPointerMoveCapture={interactions.handleCanvasPointerMoveCapture}
        handleCanvasPointerUpCapture={interactions.handleCanvasPointerUpCapture}
        handleCanvasDoubleClickCapture={interactions.handleCanvasDoubleClickCapture}
        handleCanvasPaste={interactions.handleCanvasPaste}
        handleCanvasDragOver={interactions.handleCanvasDragOver}
        handleCanvasDrop={interactions.handleCanvasDrop}
        onNodesChange={changePath.applyChanges}
        onPaneClick={spaceUi.onPaneClick}
        onPaneContextMenu={spaceUi.onPaneContextMenu}
        onNodeClick={interactions.handleNodeClick}
        onNodeContextMenu={spaceUi.onNodeContextMenu}
        onSelectionContextMenu={spaceUi.onSelectionContextMenu}
        onNodeDragStart={ownership.handleNodeDragStart}
        onSelectionDragStart={ownership.handleSelectionDragStart}
        onNodeDragStop={ownership.handleNodeDragStop}
        onSelectionDragStop={ownership.handleSelectionDragStop}
        openExplorerSpaceId={explorer.openExplorerSpaceId}
        explorerClipboard={explorer.explorerClipboard}
        quickPreview={explorer.quickPreview}
        taskTagOptions={taskUi.taskTagOptions}
        spaceWorktreeOperations={spaceUi.spaceWorktreeOperations}
        spaceWorktreeMismatchDropWarning={ownership.spaceWorktreeMismatchDropWarning}
      />
      <CanvasEffects
        workspaceId={workspaceId}
        workspacePath={workspacePath}
        environmentVariables={environmentVariables}
        canvasRef={canvasRef}
        shortcutsEnabled={shortcutsEnabled}
        activeSpaceId={activeSpaceId}
        agentSettings={agentSettings}
        terminalDisplayMetrics={terminalDisplayMetrics}
        focusNodeTargetZoom={focusNodeTargetZoom}
        isFocusNodeTargetZoomPreviewing={isFocusNodeTargetZoomPreviewing}
        focusNodeId={props.focusNodeId}
        focusNodeInput={props.focusNodeInput}
        focusSpaceId={props.focusSpaceId}
        focusSequence={props.focusSequence}
        expandNode={collapse.expandNode}
        focusSpaceInViewport={spacesApi.focusSpaceInViewport}
        requestNodeClose={taskUi.requestNodeClose}
        requestNodeDelete={taskUi.requestNodeDelete}
        listAgentSessions={agentSupport.listAgentSessionsForNode}
        abortDragIfGrabbedWindowGone={changePath.abortDragIfGrabbedWindowGone}
        openExplorerSpaceId={explorer.openExplorerSpaceId}
        closeSpaceExplorer={explorer.closeSpaceExplorer}
      />
    </WorkspaceCanvasProviders>
  )
}
