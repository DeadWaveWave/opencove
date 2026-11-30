import { useCallback } from 'react'
import type { NodeLabelColorOverride } from '@shared/types/labelColor'
import { useReadCanvasSelection } from '../../../store/canvasStoreContext'
import type { UseWorkspaceCanvasNodesStoreResult } from './useNodesStore.types'

/** Sets the label colour of the windows that are selected when the command runs. */
export function useSelectedNodeLabelColorOverride(
  setNodeLabelColorOverride: UseWorkspaceCanvasNodesStoreResult['setNodeLabelColorOverride'],
): (override: NodeLabelColorOverride) => void {
  const readSelection = useReadCanvasSelection()

  return useCallback(
    override => {
      setNodeLabelColorOverride(readSelection().nodeIds, override)
    },
    [readSelection, setNodeLabelColorOverride],
  )
}
