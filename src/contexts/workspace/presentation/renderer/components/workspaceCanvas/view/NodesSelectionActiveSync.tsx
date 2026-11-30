import { useCanvasSelection } from '../../../store/canvasStoreContext'
import type { CanvasSelectionState } from '../../../store/canvasStore.selection'
import { useWorkspaceCanvasNodesSelectionActive } from '../hooks/useNodesSelectionActive'

const selectSelectedNodeCount = (selection: CanvasSelectionState) => selection.nodeIds.length

/**
 * Keeps React Flow's `nodesSelectionActive` in step with the selection. It renders nothing and is
 * the only subscriber to that flag, to `userSelectionActive` and to the selected count: a change of
 * any of them renders this leaf, not `WorkspaceCanvasInner` (S7, PR 3; S9 of #647, where Inner
 * stops passing the count).
 */
export function NodesSelectionActiveSync(): null {
  useWorkspaceCanvasNodesSelectionActive(useCanvasSelection(selectSelectedNodeCount))
  return null
}
