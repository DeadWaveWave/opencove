import { useEffect } from 'react'
import { isEditableDomTarget } from '../domTargets'
import type { SelectionDraftState } from '../types'
import { useReadCanvasSelection } from '../../../store/canvasStoreContext'

interface UseWorkspaceCanvasLifecycleParams {
  workspaceId: string
  selectionDraftRef: React.MutableRefObject<SelectionDraftState | null>
  requestNodeDelete: (nodeIds: readonly string[]) => void
}

export function useWorkspaceCanvasLifecycle({
  workspaceId,
  selectionDraftRef,
  requestNodeDelete,
}: UseWorkspaceCanvasLifecycleParams): void {
  const readSelection = useReadCanvasSelection()

  useEffect(() => {
    selectionDraftRef.current = null
  }, [selectionDraftRef, workspaceId])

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
          return
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [readSelection, requestNodeDelete])
}
