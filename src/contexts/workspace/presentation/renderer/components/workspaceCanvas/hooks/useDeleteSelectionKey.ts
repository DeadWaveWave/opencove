import { useEffect } from 'react'
import { isEditableDomTarget } from '../domTargets'
import { useReadCanvasSelection } from '../../../store/canvasStoreContext'

/** Delete and Backspace ask to delete the selected windows, unless a text field has the keys. */
export function useDeleteSelectionKey({
  requestNodeDelete,
}: {
  requestNodeDelete: (nodeIds: readonly string[]) => void
}): void {
  const readSelection = useReadCanvasSelection()

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isEditableDomTarget(event.target)
      ) {
        const selectedNodeIds = readSelection().nodeIds
        if (selectedNodeIds.length > 0) {
          event.preventDefault()
          event.stopPropagation()
          requestNodeDelete(selectedNodeIds)
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [readSelection, requestNodeDelete])
}
