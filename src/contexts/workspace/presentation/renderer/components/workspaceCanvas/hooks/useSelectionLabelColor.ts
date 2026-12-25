import { useCallback } from 'react'
import type { NodeLabelColorOverride } from '@shared/types/labelColor'
import { useReadCanvasSelection } from '../../../store/canvasStoreContext'
import type { CanvasSpaceCommands } from '../canvasCommands'
import type { UseWorkspaceCanvasNodesStoreResult } from './useNodesStore.types'

/** Sets the label colour of the windows and the Spaces that are selected when the command runs. */
export function useSelectionLabelColor(
  setNodeLabelColorOverride: UseWorkspaceCanvasNodesStoreResult['setNodeLabelColorOverride'],
  setSpaceLabelColor: CanvasSpaceCommands['setLabelColor'],
): (override: NodeLabelColorOverride) => void {
  const readSelection = useReadCanvasSelection()

  return useCallback(
    override => {
      const { nodeIds, spaceIds } = readSelection()
      if (nodeIds.length > 0) {
        setNodeLabelColorOverride(nodeIds, override)
      }
      // A Space has a colour or none; only a window has a default to go back to.
      if (override !== null) {
        spaceIds.forEach(id => setSpaceLabelColor(id, override === 'none' ? null : override))
      }
    },
    [readSelection, setNodeLabelColorOverride, setSpaceLabelColor],
  )
}
