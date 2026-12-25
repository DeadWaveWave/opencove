import React, { useState } from 'react'
import {
  PanOnScrollMode,
  ReactFlow,
  SelectionMode,
  useStoreApi,
  type Edge,
  type Node,
} from '@xyflow/react'
import type { TerminalNodeData } from '../../types'
import { ViewportSpaceReporter } from './viewportSpace'
import { MAX_CANVAS_ZOOM, MIN_CANVAS_ZOOM } from './constants'
import type { WorkspaceCanvasViewProps } from './WorkspaceCanvasView.types'
import { useActiveExplorerSpace } from './hooks/useActiveExplorerSpace'
import { useWorkspaceCanvasGlobalDismissals } from './hooks/useGlobalDismissals'
import {
  useCanvasSelection,
  useCanvasUi,
  useCanvasWorktreeOperations,
  useCanvasUiCommands,
  useReadCanvasDocument,
} from '../../store/canvasStoreContext'
import type { CanvasUiState } from '../../store/canvasStore.ui'
import type { WorktreeOperationsState } from '../../store/canvasSession.worktreeOperations'
import { resolveCanvasInputMode } from '../../utils/inputModality'
import { useCanvasCommands } from './canvasCommands.context'
import { useWorkspaceCanvasLabelColorFilter } from './hooks/useLabelColorFilter'
import { useViewportDprSnapping } from './hooks/useViewportDprSnapping'
import { useSpaceWorktreeBusyLabels } from './hooks/useSpaceWorktreeBusyLabels'
import { WorkspaceCanvasMenus } from './view/WorkspaceCanvasMenus'
import { WorkspaceCanvasBackground } from './view/WorkspaceCanvasBackground'
import { WorkspaceEdgeBeacons } from './view/WorkspaceEdgeBeacons'
import { WorkspaceSpaceCards } from './glance/WorkspaceSpaceCards'
import { WorkspaceFarView } from './view/WorkspaceFarView'
import { WorkspaceEmptyCanvas } from './view/WorkspaceEmptyCanvas'
import { WorkspaceCanvasWindows } from './view/WorkspaceCanvasWindows'
import { WorkspaceSelectionDraftOverlay } from './view/WorkspaceSelectionDraftOverlay'
import { WorkspaceSnapGuidesOverlay } from './view/WorkspaceSnapGuidesOverlay'
import { WorkspaceSpaceExplorerOverlay } from './view/WorkspaceSpaceExplorerOverlay'
import { WorkspaceSpaceQuickPreview } from './view/WorkspaceSpaceQuickPreview'
import { WorkspaceSpaceRegionsOverlay } from './view/WorkspaceSpaceRegionsOverlay'
import { WorkspaceCanvasChrome } from './view/WorkspaceCanvasChrome'
import { useShiftKeyHeld } from './view/useShiftKeyHeld'
import { useCanvasViewPointerEvents } from './hooks/useCanvasViewPointerEvents'
import { useCardSelectionClick } from './hooks/useCardSelectionClick'
import { writeViewportInteractionActive } from '../terminalNode/reactFlowState'
import { selectDragSurfaceMode } from '../../store/canvasStore.selection'

const selectExplorerSpaceId = (ui: CanvasUiState) => ui.explorerSpaceId
const selectExplorerClipboard = (ui: CanvasUiState) => ui.explorerClipboard
const selectDetectedInputMode = (ui: CanvasUiState) => ui.detectedInputMode
const selectWheelGestureCaptureActive = (ui: CanvasUiState) => ui.wheelGestureCaptureActive
const selectOperations = (state: WorktreeOperationsState) => state.operations

export function WorkspaceCanvasView({
  workspaceId,
  canvasRef,
  onCanvasClick,
  handleCanvasPointerDownCapture,
  handleCanvasPointerMoveCapture,
  handleCanvasPointerUpCapture,
  handleCanvasDoubleClickCapture,
  handleCanvasWheelCapture,
  handleCanvasPaste,
  handleCanvasDragOver,
  handleCanvasDrop,
  nodes,
  edges,
  nodeTypes,
  onNodesChange,
  onPaneClick,
  onPaneContextMenu,
  onNodeClick,
  onNodeContextMenu,
  onSelectionContextMenu,
  onNodeDragStart,
  onSelectionDragStart,
  onNodeDragStop,
  onSelectionDragStop,
  useManualCanvasWheelGestures,
  spaceVisuals,
  spaceFramePreview,
  selectedNodeCount,
  spaces,
  taskTagOptions,
  agentSettings,
  workspacePath,
  worktreesRoot,
}: WorkspaceCanvasViewProps): React.JSX.Element {
  const reactFlowStore = useStoreApi()
  // What the canvas shows of the `ui` slice it subscribes to here, and not in Inner (#821 item 4).
  const openExplorerSpaceId = useCanvasUi(selectExplorerSpaceId)
  const explorerClipboard = useCanvasUi(selectExplorerClipboard)
  const detectedInputMode = useCanvasUi(selectDetectedInputMode)
  const isCanvasWheelGestureCaptureActive = useCanvasUi(selectWheelGestureCaptureActive)
  const spaceWorktreeOperations = useCanvasWorktreeOperations(selectOperations)
  const resolvedCanvasInputMode = resolveCanvasInputMode(
    agentSettings.canvasInputMode,
    detectedInputMode,
  )
  const isTrackpadCanvasMode = resolvedCanvasInputMode === 'trackpad'
  const isShiftPressed = useShiftKeyHeld()
  const isDragSurfaceSelectionMode = useCanvasSelection(selectDragSurfaceMode)
  const {
    labelColorFilter,
    toggleLabelColorFilter,
    usedLabelColors,
    filteredNodes,
    filteredEdges,
  } = useWorkspaceCanvasLabelColorFilter({ nodes, edges, spaces })
  const busyOperationBySpaceId = useSpaceWorktreeBusyLabels(spaceWorktreeOperations)

  const ui = useCanvasUiCommands()
  const commands = useCanvasCommands()
  const { explorer } = commands

  const hasSelectedSpaces = useCanvasSelection(selection => selection.spaceIds.length > 0)
  useWorkspaceCanvasGlobalDismissals({
    canvasRef,
    hasSelection: selectedNodeCount > 0 || hasSelectedSpaces,
    clearNodeSelection: commands.selection.clear,
  })

  const { snapViewport } = useViewportDprSnapping(canvasRef)

  // React Flow reads `defaultViewport` once, when it creates its pan-zoom instance, so the first
  // paint already shows the committed camera. Read here once, from the document: a later commit
  // changes no prop and renders neither the canvas nor Inner (#647 S8). The entry places the camera
  // of every later workspace.
  const readDocument = useReadCanvasDocument()
  const [defaultViewport] = useState(() => readDocument().viewport)

  const activeExplorerSpace = useActiveExplorerSpace(openExplorerSpaceId, spaces, spaceFramePreview)

  const pointerEvents = useCanvasViewPointerEvents({
    canvasRef,
    useManualCanvasWheelGestures,
    handleCanvasWheelCapture,
    handleCanvasPointerDownCapture,
    handleCanvasPointerMoveCapture,
    handleCanvasPointerUpCapture,
  })

  const handleClickCapture = useCardSelectionClick(canvasRef, commands.selection.toggleWindow)

  return (
    <>
      <div
        ref={canvasRef}
        className="workspace-canvas"
        data-canvas-input-mode={resolvedCanvasInputMode}
        data-cove-wheel-gesture-capture-active={
          isCanvasWheelGestureCaptureActive ? 'true' : 'false'
        }
        data-selected-node-count={selectedNodeCount}
        data-cove-drag-surface-selection-mode={isDragSurfaceSelectionMode ? 'true' : 'false'}
        tabIndex={-1}
        onClick={onCanvasClick}
        onPaste={handleCanvasPaste}
        onDragOver={handleCanvasDragOver}
        onDrop={handleCanvasDrop}
        onClickCapture={handleClickCapture}
        onDoubleClickCapture={handleCanvasDoubleClickCapture}
        {...pointerEvents}
      >
        <ReactFlow<Node<TerminalNodeData>, Edge>
          nodes={filteredNodes}
          edges={filteredEdges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onError={code => {
            // Suppress error015: "drag a node that is not initialized"
            // This fires harmlessly when a node is dragged before its dimensions
            // have been measured by React Flow's internal ResizeObserver.
            if (code === '015') {
              return
            }
            // eslint-disable-next-line no-console
            console.warn(`[React Flow] error ${code}`)
          }}
          onPaneClick={onPaneClick}
          onPaneContextMenu={onPaneContextMenu}
          onNodeClick={onNodeClick}
          onNodeContextMenu={onNodeContextMenu}
          onSelectionContextMenu={onSelectionContextMenu}
          onNodeDragStart={onNodeDragStart}
          onSelectionDragStart={onSelectionDragStart}
          onNodeDragStop={onNodeDragStop}
          onSelectionDragStop={onSelectionDragStop}
          onMoveStart={() => {
            writeViewportInteractionActive(reactFlowStore, true)
          }}
          onMoveEnd={() => {
            writeViewportInteractionActive(reactFlowStore, false)
            snapViewport()
          }}
          selectionMode={SelectionMode.Partial}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          selectionOnDrag={isTrackpadCanvasMode || isShiftPressed}
          nodesDraggable
          elementsSelectable
          panOnDrag={isTrackpadCanvasMode ? false : !isShiftPressed}
          zoomOnScroll={!useManualCanvasWheelGestures}
          panOnScroll={false}
          panOnScrollMode={PanOnScrollMode.Free}
          zoomOnPinch={!useManualCanvasWheelGestures}
          zoomOnDoubleClick={false}
          defaultViewport={defaultViewport}
          minZoom={MIN_CANVAS_ZOOM}
          maxZoom={MAX_CANVAS_ZOOM}
          proOptions={{ hideAttribution: true }}
        >
          <WorkspaceCanvasBackground
            key={workspaceId}
            settings={agentSettings}
            canvasRef={canvasRef}
            nodes={filteredNodes}
            spaceVisuals={spaceVisuals}
            spaceFramePreview={spaceFramePreview}
          />
          <WorkspaceSpaceRegionsOverlay
            workspacePath={workspacePath}
            spaceVisuals={spaceVisuals}
            busyOperationBySpaceId={busyOperationBySpaceId}
            spaceFramePreview={spaceFramePreview}
            openExplorerSpaceId={openExplorerSpaceId}
          />
          <WorkspaceFarView canvasRef={canvasRef} nodes={filteredNodes} />
          <WorkspaceSpaceCards
            canvasRef={canvasRef}
            workspacePath={workspacePath}
            spaceVisuals={spaceVisuals}
            spaces={spaces}
            nodes={filteredNodes}
            spaceFramePreview={spaceFramePreview}
          />
          <WorkspaceEdgeBeacons nodes={filteredNodes} canvasRef={canvasRef} />
          <ViewportSpaceReporter workspaceId={workspaceId} spaces={spaces} />
        </ReactFlow>
        {activeExplorerSpace && activeExplorerSpace.rect ? (
          <WorkspaceSpaceExplorerOverlay
            key={activeExplorerSpace.id}
            workspaceId={workspaceId}
            workspacePath={workspacePath}
            space={activeExplorerSpace}
            spaceId={activeExplorerSpace.id}
            spaceName={activeExplorerSpace.name}
            targetMountId={activeExplorerSpace.targetMountId ?? null}
            directoryPath={
              activeExplorerSpace.directoryPath.trim().length > 0
                ? activeExplorerSpace.directoryPath
                : workspacePath
            }
            rect={activeExplorerSpace.rect}
            agentSettings={agentSettings}
            explorerClipboard={explorerClipboard}
            setExplorerClipboard={explorer.setClipboard}
            findBlockingOpenDocument={explorer.findBlockingOpenDocument}
            onShowMessage={commands.shell.showMessage}
            onClose={explorer.close}
            onPreviewFile={(uri, options) => explorer.preview(activeExplorerSpace.id, uri, options)}
            onOpenFile={(uri, options) => explorer.open(activeExplorerSpace.id, uri, options)}
            onDismissQuickPreview={explorer.dismissQuickPreview}
          />
        ) : null}
        <WorkspaceSpaceQuickPreview />
        <WorkspaceSnapGuidesOverlay />
        <WorkspaceSelectionDraftOverlay canvasRef={canvasRef} />
        {nodes.length === 0 && spaces.length === 0 ? (
          <WorkspaceEmptyCanvas key={workspaceId} agentSettings={agentSettings} />
        ) : null}
        <WorkspaceCanvasMenus
          nodes={nodes}
          spaces={spaces}
          workspaceId={workspaceId}
          workspacePath={workspacePath}
          agentSettings={agentSettings}
        />
        <WorkspaceCanvasWindows
          taskTagOptions={taskTagOptions}
          spaces={spaces}
          nodes={nodes}
          workspacePath={workspacePath}
          worktreesRoot={worktreesRoot}
          agentSettings={agentSettings}
        />
      </div>
      <WorkspaceCanvasChrome
        canvasRef={canvasRef}
        nodes={nodes}
        spaces={spaces}
        defaultAgentProvider={agentSettings.defaultProvider}
        usedLabelColors={usedLabelColors}
        activeLabelColorFilter={labelColorFilter}
        onToggleLabelColorFilter={color => {
          ui.closeMenus()
          commands.selection.clear()
          toggleLabelColorFilter(color)
        }}
      />
    </>
  )
}
