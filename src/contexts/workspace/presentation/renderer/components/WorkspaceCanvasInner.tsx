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
import { useWorkspaceCanvasLaunchFeatures } from './workspaceCanvas/hooks/useCanvasLaunchFeatures'
import { useWorkspaceCanvasSpaceFeatures } from './workspaceCanvas/hooks/useCanvasSpaceFeatures'
import { useCanvasNodeCommandsFromSources } from './workspaceCanvas/hooks/useCanvasNodeCommandSources'
import { useCanvasCommitProbe } from './shared/windowCommitProbe'

/**
 * The composition root of the canvas (S9 of #647): the feature hooks, the two command objects, the
 * providers, the host and the effects. It subscribes to nothing and takes no document, so it renders
 * for configuration and the local state of its hooks, never for a write, a selection or a frame.
 */
export function WorkspaceCanvasInner(props: WorkspaceCanvasInnerProps) {
  const { workspaceId, workspacePath, environmentVariables, worktreesRoot, activeSpaceId } = props
  const {
    agentSettings,
    readAgentSettings,
    onShowMessage,
    terminalDisplayMetrics,
    retryNodePreparation,
    approveNodeFolder,
  } = props
  const { terminalDisplayCalibration = null } = props
  const { shortcutsEnabled = true, isFocusNodeTargetZoomPreviewing = false } = props
  const { standardWindowSizeBucket, focusNodeTargetZoom, browserDefaultMode } = agentSettings
  useCanvasCommitProbe('WorkspaceCanvasInner', props)
  const reactFlow = useReactFlow<Node<TerminalNodeData>, Edge>()
  const canvasRef = useRef<HTMLDivElement>(null)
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
  const { agentSupport, taskUi, roleActions } = useWorkspaceCanvasLaunchFeatures({
    config: props,
    nodeStore,
  })
  const { directoryOps, spacesApi, spaceDrag, ownership, explorer } =
    useWorkspaceCanvasSpaceFeatures({
      config: props,
      canvasRef,
      reactFlow,
      nodeDragSession,
      nodeStore,
      expandNode: collapse.expandNode,
    })
  const noteToTask = hooks.useWorkspaceCanvasNoteToTaskConversion({
    onShowMessage,
    readAgentSettings,
  })
  const arrange = hooks.useWorkspaceCanvasArrange({ reactFlow, readAgentSettings, onShowMessage })
  const interactions = hooks.useWorkspaceCanvasInteractions({
    canvasRef,
    reactFlow,
    workspaceId,
    workspacePath,
    environmentVariables,
    onShowMessage,
    terminalDisplayMetrics,
    standardWindowSizeBucket,
    browserDefaultMode,
    focusNodeTargetZoom,
    isTrackpadCanvasMode: inputMode.isTrackpadCanvasMode,
    focusNodeOnClick: agentSettings.focusNodeOnClick,
    websiteWindowsEnabled: agentSettings.websiteWindowPolicy.enabled,
    websiteWindowPasteEnabled: agentSettings.experimentalWebsiteWindowPasteEnabled,
    defaultTerminalProfileId: agentSettings.defaultTerminalProfileId,
    terminalFontSize: agentSettings.terminalFontSize,
    createNodeForSession: nodeStore.createNodeForSession,
    createNoteNode: nodeStore.createNoteNode,
    createImageNode: nodeStore.createImageNode,
    createWebsiteNode: nodeStore.createWebsiteNode,
  })
  const nodeCommands = useCanvasNodeCommandsFromSources({
    reactFlow,
    readAgentSettings,
    onShowMessage,
    interactions,
    nodeStore,
    agentSupport,
    taskUi,
    roleActions,
    noteToTask,
    terminalPreparation: { retryNodePreparation, approveNodeFolder },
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
  const commands = useComposedCanvasCommands({
    actionBar,
    interactions,
    createPluginNodeFromContextMenu,
    nodeStore,
    agentSupport,
    roleActions,
    arrange,
    spacesApi,
    spaceDrag,
    spaceUi,
    directoryOps,
    explorer,
    noteToTask,
    taskUi,
    ownership,
    shell: props,
  })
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
