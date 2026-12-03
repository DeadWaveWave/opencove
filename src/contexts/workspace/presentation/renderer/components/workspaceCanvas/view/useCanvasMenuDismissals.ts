import { useEffect } from 'react'
import type { CanvasUiState } from '../../../store/canvasStore.ui'
import { useCanvasUi, useCanvasUiCommands } from '../../../store/canvasStoreContext'

const selectIsAnyMenuOpen = (ui: CanvasUiState) =>
  ui.contextMenu !== null || ui.spaceActionMenu !== null

/** Closes the canvas menus on a left pointer-down outside them. Mounted by the menus' own leaf. */
export function useWorkspaceCanvasMenuDismissals(): void {
  const ui = useCanvasUiCommands()
  const isAnyMenuOpen = useCanvasUi(selectIsAnyMenuOpen)

  useEffect(() => {
    if (!isAnyMenuOpen) {
      return
    }

    const handleWindowPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) {
        return
      }

      if (event.target.closest('.workspace-context-menu')) {
        return
      }

      ui.closeMenus()
    }

    window.addEventListener('pointerdown', handleWindowPointerDown, true)

    return () => {
      window.removeEventListener('pointerdown', handleWindowPointerDown, true)
    }
  }, [isAnyMenuOpen, ui])
}
