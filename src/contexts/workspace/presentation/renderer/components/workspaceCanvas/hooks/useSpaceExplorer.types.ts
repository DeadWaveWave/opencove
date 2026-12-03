import type { UseWorkspaceCanvasNodesStoreResult } from './useNodesStore.types'
import React from 'react'
import type { Edge, Node, ReactFlowInstance } from '@xyflow/react'
import type { ImageNodeData, Point, TerminalNodeData, WorkspaceSpaceRect } from '../../../types'
import type { NodeCreationPlacementOptions } from '../types'
import type { SpaceExplorerClipboardItem } from '../view/WorkspaceSpaceExplorerOverlay.operations'
import type { WorkspaceCanvasNodeDragSession } from './useNodeDragSession'
import type { ExplorerPlacementPx } from './useSpaceExplorer.placement'
import type { SpaceExplorerOpenDocumentBlock } from './useSpaceExplorer.guards'

export type WorkspaceCanvasSpaceExplorerArgs = {
  workspaceId: string
  canvasRef: React.RefObject<HTMLDivElement | null>
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>, Edge>
  nodeDragSession: Pick<
    WorkspaceCanvasNodeDragSession,
    'clearNodeDragProjection' | 'projectNodeDrag' | 'endNodeDragSession' | 'beginNodeDragSession'
  >
  finalizeDraggedNodeDrop: (input: {
    draggedNodeIds: string[]
    draggedNodePositionById: Map<string, { x: number; y: number }>
    dragStartNodePositionById: Map<string, { x: number; y: number }>
    dragStartAllNodePositionById?: Map<string, { x: number; y: number }>
    dragStartSpaceRectById?: Map<string, WorkspaceSpaceRect>
    dropFlowPoint: { x: number; y: number }
    fallbackNodes: Node<TerminalNodeData>[]
    spaceRectOverrideById?: ReadonlyMap<string, WorkspaceSpaceRect> | null
  }) => void
  createDocumentNode: UseWorkspaceCanvasNodesStoreResult['createDocumentNode']
  expandNode?: (nodeId: string) => Node<TerminalNodeData> | undefined
  createImageNode: (
    anchor: Point,
    image: ImageNodeData,
    placement?: NodeCreationPlacementOptions,
  ) => Node<TerminalNodeData> | null
  standardWindowSizeBucket: 'compact' | 'regular' | 'large'
}

/**
 * The explorer's commands. Its Space, clipboard and preview are the canvas store's `ui` slice
 * (#821 item 4): the leaves that show them subscribe, and this result holds no state.
 */
export type WorkspaceCanvasSpaceExplorerResult = {
  openSpaceExplorer: (spaceId: string) => void
  closeSpaceExplorer: () => void
  toggleSpaceExplorer: (spaceId: string) => void
  setExplorerClipboard: (next: SpaceExplorerClipboardItem | null) => void
  findBlockingOpenDocument: (uri: string) => SpaceExplorerOpenDocumentBlock | null
  previewFileInSpace: (
    spaceId: string,
    uri: string,
    options?: { explorerPlacementPx?: ExplorerPlacementPx },
  ) => void
  openFileInSpace: (
    spaceId: string,
    uri: string,
    options?: { explorerPlacementPx?: ExplorerPlacementPx },
  ) => void
  dismissQuickPreview: () => void
  materializeQuickPreview: () => void
  beginQuickPreviewDrag: (event: React.MouseEvent<HTMLElement>) => void
}
