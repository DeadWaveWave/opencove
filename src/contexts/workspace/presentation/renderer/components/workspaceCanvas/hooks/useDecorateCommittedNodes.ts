import { useCallback } from 'react'
import type { Node } from '@xyflow/react'
import type { TerminalNodeData } from '../../../types'
import { decorateFlowNodes } from '../../../utils/canvasLiveNodes'
import { useReadCanvasSelection } from '../../../store/canvasStoreContext'

/**
 * The committed view of a canvas: nodes of the document with `selected` and `dragHandle` derived
 * from the selection slice, read when the function runs.
 * It is the one derivation of the committed view that handlers use (the change path, which needs
 * what React Flow shows); the flow host renders the same function (`decorateFlowNodes`), so both get the same
 * view object for a node that did not change. The node writer does not use it: a recipe is given
 * the committed nodes, which hold no `selected` or `dragHandle` (S7). A gesture's live positions
 * are never part of it.
 */
export function useDecorateCommittedNodes(): (
  documentNodes: Node<TerminalNodeData>[],
) => Node<TerminalNodeData>[] {
  const readSelection = useReadCanvasSelection()

  return useCallback(
    documentNodes => {
      const selection = readSelection()
      return decorateFlowNodes(documentNodes, new Set(selection.nodeIds), selection.dragSurfaceMode)
    },
    [readSelection],
  )
}
