import type * as React from 'react'
import type { Edge, Node, NodeTypes, OnNodesChange } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceSpaceRect, WorkspaceSpaceState } from '../../types'
import type {
  SpaceVisual,
  SpaceWorktreeMismatchDropWarningState,
  SpaceWorktreeOperationState,
  WorkspaceCanvasQuickPreviewState,
  WorkspaceCanvasProps,
} from './types'
import type { SpaceExplorerClipboardItem } from './view/WorkspaceSpaceExplorerOverlay.operations'

/**
 * What the canvas view renders and the handlers it hands to its elements: React Flow's, and those
 * of the root element (pointer, wheel, click, paste, drag and drop). The actions of the chrome (the
 * menus, the windows, the action bar, the top overlays, the Space overlay) are not props: each leaf
 * reads its family of `CanvasCommands` from context (S9 of #647).
 */
export interface WorkspaceCanvasViewProps {
  workspaceId: string
  canvasRef: React.RefObject<HTMLDivElement | null>
  resolvedCanvasInputMode: string
  isCanvasWheelGestureCaptureActive: boolean
  onCanvasClick: () => void
  handleCanvasPointerDownCapture: React.PointerEventHandler<HTMLDivElement>
  handleCanvasPointerMoveCapture: React.PointerEventHandler<HTMLDivElement>
  handleCanvasPointerUpCapture: React.PointerEventHandler<HTMLDivElement>
  handleCanvasDoubleClickCapture: React.MouseEventHandler<HTMLDivElement>
  handleCanvasWheelCapture: (event: WheelEvent) => void
  handleCanvasPaste?: React.ClipboardEventHandler<HTMLDivElement>
  handleCanvasDragOver?: React.DragEventHandler<HTMLDivElement>
  handleCanvasDrop?: React.DragEventHandler<HTMLDivElement>
  nodes: Node<TerminalNodeData>[]
  edges: Edge[]
  nodeTypes: NodeTypes
  onNodesChange: OnNodesChange<Node<TerminalNodeData>>
  onPaneClick: (event: React.MouseEvent | MouseEvent) => void
  onPaneContextMenu: (event: React.MouseEvent | MouseEvent) => void
  onNodeClick: (event: React.MouseEvent, node: Node<TerminalNodeData>) => void
  onNodeContextMenu: (event: React.MouseEvent, node: Node<TerminalNodeData>) => void
  onSelectionContextMenu: (event: React.MouseEvent, selectedNodes: Node<TerminalNodeData>[]) => void
  onNodeDragStart: (
    event: React.MouseEvent,
    node: Node<TerminalNodeData>,
    nodes: Node<TerminalNodeData>[],
  ) => void
  onSelectionDragStart: (event: React.MouseEvent, nodes: Node<TerminalNodeData>[]) => void
  onNodeDragStop: (
    event: React.MouseEvent,
    node: Node<TerminalNodeData>,
    nodes: Node<TerminalNodeData>[],
  ) => void
  onSelectionDragStop: (event: React.MouseEvent, nodes: Node<TerminalNodeData>[]) => void
  isTrackpadCanvasMode: boolean
  useManualCanvasWheelGestures: boolean
  spaceVisuals: SpaceVisual[]
  spaceFramePreview: ReadonlyMap<string, WorkspaceSpaceRect> | null
  openExplorerSpaceId: string | null
  explorerClipboard: SpaceExplorerClipboardItem | null
  quickPreview: WorkspaceCanvasQuickPreviewState | null
  selectedNodeCount: number
  spaces: WorkspaceSpaceState[]
  taskTagOptions: string[]
  spaceWorktreeMismatchDropWarning: SpaceWorktreeMismatchDropWarningState | null
  agentSettings: WorkspaceCanvasProps['agentSettings']
  workspacePath: string
  spaceWorktreeOperations: SpaceWorktreeOperationState[]
  worktreesRoot: string
}
