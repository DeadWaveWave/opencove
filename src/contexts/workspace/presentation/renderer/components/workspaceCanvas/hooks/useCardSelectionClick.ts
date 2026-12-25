import { useCallback, type RefObject } from 'react'
import { areWindowsCards } from '../view/canvasLod'

/**
 * A click with Shift, Command or Control on a card adds its window to the selection or takes it
 * out again, as Shift does on the window itself. React Flow would select that window alone, so it
 * must not see the click. A collapsed window has its own card, which handles its own clicks.
 */
export function useCardSelectionClick(
  canvasRef: RefObject<HTMLDivElement | null>,
  toggleWindow: (nodeId: string) => void,
): (event: React.MouseEvent<HTMLDivElement>) => void {
  return useCallback(
    event => {
      if (
        !(event.shiftKey || event.metaKey || event.ctrlKey) ||
        !(event.target instanceof Element) ||
        !areWindowsCards(canvasRef.current) ||
        event.target.closest('.cove-collapsed-card')
      ) {
        return
      }
      const nodeId = event.target.closest<HTMLElement>('.react-flow__node')?.dataset.id
      if (nodeId) {
        event.stopPropagation()
        toggleWindow(nodeId)
      }
    },
    [canvasRef, toggleWindow],
  )
}
