import { useEffect, type RefObject } from 'react'
import { useReactFlow, type Edge, type Node } from '@xyflow/react'
import type { AgentSessionSummary } from '@shared/contracts/dto'
import type { TerminalNodeData } from '../../types'
import type { CanvasUiState } from '../../store/canvasStore.ui'
import type { WorkspaceDocument } from '../../store/workspaceDocument'
import { useCanvasDocument, useCanvasUi } from '../../store/canvasStoreContext'
import {
  useCanvasSelectionRetain,
  useCanvasTestStateSync,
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

const selectNodes = (document: WorkspaceDocument) => document.nodes
const selectSpaces = (document: WorkspaceDocument) => document.spaces
const selectPendingNodeFocusId = (ui: CanvasUiState) => ui.pendingNodeFocusId

export interface CanvasEffectsProps {
  workspaceId: string
  canvasRef: RefObject<HTMLDivElement | null>
  focusNodeTargetZoom: number
  isFocusNodeTargetZoomPreviewing: boolean
  focusNodeId?: string | null
  focusNodeInput?: boolean
  focusSpaceId?: string | null
  focusSequence?: number
  expandNode: (id: string) => Node<TerminalNodeData> | undefined
  focusSpaceInViewport: (spaceId: string) => boolean
  requestNodeDelete: (nodeIds: readonly string[]) => void
  listAgentSessions: (nodeId: string, limit?: number) => Promise<AgentSessionSummary[]>
  /** From the change path: ends a node drag whose grabbed window is not in the nodes any more. */
  abortDragIfGrabbedWindowGone: (nodes: readonly Node<TerminalNodeData>[]) => void
  openExplorerSpaceId: string | null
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
  canvasRef,
  focusNodeTargetZoom,
  isFocusNodeTargetZoomPreviewing,
  focusNodeId,
  focusNodeInput,
  focusSpaceId,
  focusSequence,
  expandNode,
  focusSpaceInViewport,
  requestNodeDelete,
  listAgentSessions,
  abortDragIfGrabbedWindowGone,
  openExplorerSpaceId,
  closeSpaceExplorer,
}: CanvasEffectsProps): null {
  const reactFlow = useReactFlow<Node<TerminalNodeData>, Edge>()
  const nodes = useCanvasDocument(selectNodes)
  const spaces = useCanvasDocument(selectSpaces)
  const pendingNodeFocusId = useCanvasUi(selectPendingNodeFocusId)
  const focusTargetExists = Boolean(focusNodeId) && nodes.some(node => node.id === focusNodeId)

  useWorkspaceCanvasCreationActivation({ workspaceId, canvasRef })
  useCanvasViewportCommit({ suspended: isFocusNodeTargetZoomPreviewing })
  useWorkspaceCanvasViewportNavigation({
    canvasRef,
    workspaceId,
    reactFlow,
    focusNodeId,
    focusNodeInput,
    focusSpaceId,
    focusSequence,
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

  useCanvasSelectionRetain(nodes, spaces)
  useSpaceDocumentRepair(nodes, spaces)
  useWorkspaceCanvasPtyTaskCompletion({ workspaceId, nodes, listAgentSessions })
  useCanvasTestStateSync(nodes)
  useCreatedNodeFocus(pendingNodeFocusId, nodes)
  useEffect(() => {
    abortDragIfGrabbedWindowGone(nodes)
  }, [abortDragIfGrabbedWindowGone, nodes])
  useExplorerCloseOnMissingSpace(spaces, openExplorerSpaceId, closeSpaceExplorer)

  return null
}
