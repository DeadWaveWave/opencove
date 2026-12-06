import type * as React from 'react'
import type { Edge, Node, NodeTypes, OnNodesChange } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceSpaceRect, WorkspaceSpaceState } from '../../types'
import type { SpaceVisual, WorkspaceCanvasProps } from './types'

/**
 * What the canvas view renders and the handlers it hands to its elements: React Flow's, and those
 * of the root element (pointer, wheel, click, paste, drag and drop). The actions of the chrome (the
 * menus, the windows, the action bar, the top overlays, the Space overlay) are not props: each leaf
 * reads its family of `CanvasCommands` from context (S9 of #647). The explorer, the worktree
 * operations, the drop warning and the input mode are not props either: they are the canvas
 * store's `ui` slice and the leaves that show them subscribe (#821 item 4).
 */
export interface WorkspaceCanvasViewProps {
  workspaceId: string
  canvasRef: React.RefObject<HTMLDivElement | null>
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
    event: MouseEvent | TouchEvent,
    node: Node<TerminalNodeData>,
    nodes: Node<TerminalNodeData>[],
  ) => void
  onSelectionDragStart: (event: React.MouseEvent, nodes: Node<TerminalNodeData>[]) => void
  onNodeDragStop: (
    event: MouseEvent | TouchEvent,
    node: Node<TerminalNodeData>,
    nodes: Node<TerminalNodeData>[],
  ) => void
  onSelectionDragStop: (event: React.MouseEvent, nodes: Node<TerminalNodeData>[]) => void
  useManualCanvasWheelGestures: boolean
  spaceVisuals: SpaceVisual[]
  spaceFramePreview: ReadonlyMap<string, WorkspaceSpaceRect> | null
  selectedNodeCount: number
  spaces: WorkspaceSpaceState[]
  taskTagOptions: string[]
  agentSettings: WorkspaceCanvasProps['agentSettings']
  workspacePath: string
  worktreesRoot: string
}
