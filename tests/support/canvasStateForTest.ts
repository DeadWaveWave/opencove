import { useCallback, useMemo, useRef } from 'react'
import type { Node } from '@xyflow/react'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '../../src/contexts/workspace/presentation/renderer/types'
import { decorateFlowNodes } from '../../src/contexts/workspace/presentation/renderer/utils/canvasLiveNodes'
import {
  selectDragSurfaceMode,
  selectNodeIds,
} from '../../src/contexts/workspace/presentation/renderer/store/canvasStore.selection'
import { useCanvasSelectionRetain } from '../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasDocumentReactions'
import {
  useCanvasSelection,
  useCanvasSelectionCommands,
  useReadCanvasInteraction,
} from '../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'

/**
 * What a spec reads of the canvas's selected view: the document's nodes with the selection
 * applied, the selected ids, the DOM handle, and the change path's selection write. The canvas
 * itself has no such hook any more (S9 of #647): the flow host derives the view and the change path
 * writes the selection. A spec that asserts on the view subscribes here, as the host does.
 */
export function useCanvasStateForTest({
  nodes,
  spaces,
}: {
  nodes: Node<TerminalNodeData>[]
  spaces: WorkspaceSpaceState[]
}): {
  selectedNodeIds: readonly string[]
  syncSelectedNodeIds: (nodeIds: readonly string[]) => void
  canvasRef: React.RefObject<HTMLDivElement | null>
  flowNodes: Node<TerminalNodeData>[]
} {
  const selectedNodeIds = useCanvasSelection(selectNodeIds)
  const isDragSurfaceSelectionMode = useCanvasSelection(selectDragSurfaceMode)
  const readInteraction = useReadCanvasInteraction()
  const selectionCommands = useCanvasSelectionCommands()
  const canvasRef = useRef<HTMLDivElement>(null)
  const syncSelectedNodeIds = useCallback(
    (nodeIds: readonly string[]) => {
      if (readInteraction().selectionDraft === null) {
        selectionCommands.setNodeIds(nodeIds)
      }
    },
    [readInteraction, selectionCommands],
  )
  // The document reaction `CanvasEffects` runs, so a spec that renders the selected view also has
  // the selection pruned to the document.
  useCanvasSelectionRetain(nodes, spaces, selectedNodeIds)
  const flowNodes = useMemo(
    () => decorateFlowNodes(nodes, new Set(selectedNodeIds), isDragSurfaceSelectionMode),
    [nodes, isDragSurfaceSelectionMode, selectedNodeIds],
  )
  return { selectedNodeIds, syncSelectedNodeIds, canvasRef, flowNodes }
}
