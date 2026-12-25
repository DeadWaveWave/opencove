import { useEffect, useLayoutEffect, type RefObject } from 'react'
import { useReactFlow, type Edge, type Node } from '@xyflow/react'
import type { AgentSessionSummary } from '@shared/contracts/dto'
import type { TerminalPtyGeometryDisplayMetrics } from '@contexts/workspace/domain/terminalPtyGeometry'
import type { TerminalNodeData } from '../../types'
import type { CanvasFocusRequest, WorkspaceCanvasProps } from './types'
import type { CanvasUiState } from '../../store/canvasStore.ui'
import type { WorkspaceDocument } from '../../store/workspaceDocument'
import { selectNodeIds } from '../../store/canvasStore.selection'
import { useCanvasDocument, useCanvasSelection, useCanvasUi } from '../../store/canvasStoreContext'
import {
  useCanvasSelectionRetain,
  useCanvasTestStateSync,
  useCollapsedCardOverlapRepair,
  useExplorerCloseOnMissingSpace,
  useSpaceDocumentRepair,
} from './hooks/useCanvasDocumentReactions'
import { useCanvasViewportCommit } from './hooks/useCanvasViewportCommit'
import { useCreatedNodeFocus } from './hooks/useCreatedNodeFocus'
import { useDeleteSelectionKey } from './hooks/useDeleteSelectionKey'
import { useFocusTargetZoomPreview } from './hooks/useFocusTargetZoomPreview'
import { useWorkspaceCanvasPtyTaskCompletion } from './hooks/usePtyTaskCompletion'
import { useWorkspaceCanvasCreationActivation } from './hooks/useCreationActivation'
import { useWorkspaceCanvasViewportNavigation } from './hooks/useViewportNavigation'
import { useWorkspaceCanvasShortcutActions } from './hooks/useCanvasShortcutActions'
import { useCanvasCommands } from './canvasCommands.context'
import { publishCanvasCommands } from './canvasCommandBridge'
import { isFocusTargetShown } from './canvasEffects.helpers'

const selectNodes = (document: WorkspaceDocument) => document.nodes
const selectSpaces = (document: WorkspaceDocument) => document.spaces
const selectExplorerSpaceId = (ui: CanvasUiState) => ui.explorerSpaceId
const selectPendingNodeFocusId = (ui: CanvasUiState) => ui.pendingNodeFocusId

export interface CanvasEffectsProps {
  workspaceId: string
  workspacePath: string
  environmentVariables?: Record<string, string>
  canvasRef: RefObject<HTMLDivElement | null>
  shortcutsEnabled: boolean
  activeSpaceId: string | null
  agentSettings: WorkspaceCanvasProps['agentSettings']
  terminalDisplayMetrics: TerminalPtyGeometryDisplayMetrics
  focusNodeTargetZoom: number
  isFocusNodeTargetZoomPreviewing: boolean
  focusRequest?: CanvasFocusRequest | null
  expandNode: (id: string) => Node<TerminalNodeData> | undefined
  focusSpaceInViewport: (spaceId: string) => boolean
  requestNodeClose: (nodeId: string) => Promise<void>
  requestNodeDelete: (nodeIds: readonly string[]) => void
  listAgentSessions: (nodeId: string, limit?: number) => Promise<AgentSessionSummary[]>
  /** From the change path: ends a node drag whose grabbed window is not in the nodes any more. */
  abortDragIfGrabbedWindowGone: (nodes: readonly Node<TerminalNodeData>[]) => void
  closeSpaceExplorer: () => void
}

/**
 * The behaviours of the canvas that react to the document or to the lifecycle of the workspace, in
 * one component that renders nothing (S9 of #647). It is the host's later sibling, so its effects
 * run after the host subtree's, as `WorkspaceCanvasInner`'s did; it subscribes to the document, so
 * a document write renders it and Inner does not. Values that Inner owns arrive as props.
 *
 * The order of the first five is the camera's (S8): layout effects run in call order, so the commit
 * point subscribes before the entry places the camera, and the preview, a passive effect, restores
 * after the commit point has resumed.
 */
export function CanvasEffects({
  workspaceId,
  workspacePath,
  environmentVariables,
  canvasRef,
  shortcutsEnabled,
  activeSpaceId,
  agentSettings,
  terminalDisplayMetrics,
  focusNodeTargetZoom,
  isFocusNodeTargetZoomPreviewing,
  focusRequest,
  expandNode,
  focusSpaceInViewport,
  requestNodeClose,
  requestNodeDelete,
  listAgentSessions,
  abortDragIfGrabbedWindowGone,
  closeSpaceExplorer,
}: CanvasEffectsProps): null {
  const reactFlow = useReactFlow<Node<TerminalNodeData>, Edge>()
  const {
    create,
    agents,
    arrange,
    camera,
    spaces: spaceCommands,
    selection,
    shell,
  } = useCanvasCommands()
  const nodes = useCanvasDocument(selectNodes)
  const spaces = useCanvasDocument(selectSpaces)
  const pendingNodeFocusId = useCanvasUi(selectPendingNodeFocusId)
  const openExplorerSpaceId = useCanvasUi(selectExplorerSpaceId)
  // The selected ids only key the retain below: a selection that names a window the document does
  // not have is pruned when it is written. This component renders nothing, so it costs no paint.
  const selectedNodeIds = useCanvasSelection(selectNodeIds)
  const focusTargetExists = isFocusTargetShown(
    nodes,
    spaces,
    focusRequest?.kind === 'node' ? focusRequest.nodeId : null,
    focusRequest?.kind === 'space' ? focusRequest.spaceId : null,
  )

  useWorkspaceCanvasCreationActivation({ workspaceId, canvasRef })
  useCanvasViewportCommit({ workspaceId, suspended: isFocusNodeTargetZoomPreviewing })
  useWorkspaceCanvasViewportNavigation({
    canvasRef,
    workspaceId,
    reactFlow,
    focusRequest,
    focusTargetExists,
    expandNode,
    focusSpaceInViewport,
    focusNodeTargetZoom,
  })
  useDeleteSelectionKey({ requestNodeDelete })
  useFocusTargetZoomPreview({
    reactFlow,
    focusNodeTargetZoom,
    isPreviewing: isFocusNodeTargetZoomPreviewing,
  })

  useWorkspaceCanvasShortcutActions({
    closeNode: requestNodeClose,
    enabled: shortcutsEnabled,
    workspaceId,
    activeSpaceId,
    agentSettings,
    workspacePath,
    environmentVariables,
    canvasRef,
    reactFlow,
    nodeCreation: create,
    launchAgentAtFlowPosition: agents.launchAtFlowPosition,
    activateSpace: spaceCommands.activate,
    setActiveSpaceIdFromNodeNavigation: spaceCommands.setActiveFromNavigation,
    clearNodeSelection: selection.clear,
    onShowMessage: shell.showMessage,
    terminalDisplayMetrics,
    camera,
  })
  const { preserveWindowSizesOnArrange } = agentSettings
  useLayoutEffect(
    () =>
      publishCanvasCommands(workspaceId, {
        zoomToFit: camera.zoomToFit,
        zoomToSelection: camera.zoomToSelection,
        cameraBack: camera.back,
        cameraForward: camera.forward,
        // What "Arrange" in the canvas menu does by default, for the whole project.
        tidyUp: () =>
          arrange.all({
            order: 'position',
            spaceFit: 'tight',
            alignCanonicalSizes: !preserveWindowSizesOnArrange,
          }),
      }),
    [arrange, camera, preserveWindowSizesOnArrange, workspaceId],
  )
  useCanvasSelectionRetain(nodes, spaces, selectedNodeIds)
  useSpaceDocumentRepair(nodes, spaces)
  useCollapsedCardOverlapRepair(workspaceId, nodes, spaces)
  useWorkspaceCanvasPtyTaskCompletion({ workspaceId, nodes, listAgentSessions })
  useCanvasTestStateSync(nodes)
  useCreatedNodeFocus(pendingNodeFocusId, nodes, canvasRef)
  useEffect(() => {
    abortDragIfGrabbedWindowGone(nodes)
  }, [abortDragIfGrabbedWindowGone, nodes])
  useExplorerCloseOnMissingSpace(spaces, openExplorerSpaceId, closeSpaceExplorer)

  return null
}
