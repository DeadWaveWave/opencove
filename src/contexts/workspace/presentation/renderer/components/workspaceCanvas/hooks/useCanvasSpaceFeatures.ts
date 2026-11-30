import type { RefObject } from 'react'
import type { Edge, Node, ReactFlowInstance } from '@xyflow/react'
import type { TerminalNodeData } from '../../../types'
import type { WorkspaceCanvasInnerProps } from '../types'
import type { UseWorkspaceCanvasNodesStoreResult } from './useNodesStore.types'
import type { WorkspaceCanvasNodeDragSession } from './useNodeDragSession.types'
import { useWorkspaceCanvasSpaceDirectoryOps } from './useSpaceDirectoryOps'
import { useWorkspaceCanvasSpaceDrag } from './useSpaceDrag'
import { useWorkspaceCanvasSpaceExplorer } from './useSpaceExplorer'
import { useWorkspaceCanvasSpaceOwnership } from './useSpaceOwnership'
import { useWorkspaceCanvasSpaces } from './useSpaces'

/**
 * The Space features of the canvas (S9 of #647): the Spaces' own actions, their drag, the drop
 * ownership of dragged windows, the directory operations and the explorer. They share the
 * workspace's configuration and the node drag session, and the explorer takes the ownership's
 * drop finalizer and the collapse's expand function. Each reads its owners when it runs.
 */
export function useWorkspaceCanvasSpaceFeatures({
  config,
  canvasRef,
  reactFlow,
  nodeDragSession,
  nodeStore,
  expandNode,
}: {
  config: Pick<
    WorkspaceCanvasInnerProps,
    'workspaceId' | 'workspacePath' | 'activeSpaceId' | 'agentSettings' | 'onShowMessage'
  >
  canvasRef: RefObject<HTMLDivElement | null>
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>, Edge>
  nodeDragSession: Pick<
    WorkspaceCanvasNodeDragSession,
    | 'captureDragStartSpaceSelection'
    | 'getDragStartSpaceSelection'
    | 'clearDragStartSpaceSelection'
    | 'clearNodeDragProjection'
    | 'projectNodeDrag'
    | 'endNodeDragSession'
    | 'beginNodeDragSession'
  >
  nodeStore: Pick<
    UseWorkspaceCanvasNodesStoreResult,
    'closeNode' | 'createDocumentNode' | 'createImageNode'
  >
  expandNode: (nodeId: string) => Node<TerminalNodeData> | undefined
}) {
  const { workspaceId, workspacePath, activeSpaceId, agentSettings, onShowMessage } = config
  const { standardWindowSizeBucket, focusNodeTargetZoom } = agentSettings
  const directoryOps = useWorkspaceCanvasSpaceDirectoryOps({
    workspacePath,
    closeNode: nodeStore.closeNode,
  })
  const spacesApi = useWorkspaceCanvasSpaces({
    workspaceId,
    activeSpaceId,
    workspacePath,
    focusNodeTargetZoom,
    standardWindowSizeBucket,
    reactFlow,
    onShowMessage,
  })
  const spaceDrag = useWorkspaceCanvasSpaceDrag({ workspaceId, reactFlow })
  const ownership = useWorkspaceCanvasSpaceOwnership({
    workspaceId,
    workspacePath,
    reactFlow,
    nodeDragSession,
    onShowMessage,
    hideWorktreeMismatchDropWarning: agentSettings.hideWorktreeMismatchDropWarning,
  })
  const explorer = useWorkspaceCanvasSpaceExplorer({
    workspaceId,
    canvasRef,
    reactFlow,
    nodeDragSession,
    finalizeDraggedNodeDrop: ownership.finalizeDraggedNodeDrop,
    createDocumentNode: nodeStore.createDocumentNode,
    createImageNode: nodeStore.createImageNode,
    expandNode,
    standardWindowSizeBucket,
  })
  return { directoryOps, spacesApi, spaceDrag, ownership, explorer }
}
