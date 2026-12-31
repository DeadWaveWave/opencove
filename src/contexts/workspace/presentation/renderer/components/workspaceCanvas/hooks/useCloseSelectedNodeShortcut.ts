import { useEffect, useRef, type RefObject } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import {
  useReadCanvasDocument,
  useReadCanvasSelection,
  useReadCanvasUi,
} from '../../../store/canvasStoreContext'

export function useCloseSelectedNodeShortcut({
  enabled,
  canvasRef,
  closeNode,
  onShowMessage,
}: {
  enabled: boolean
  canvasRef: RefObject<HTMLDivElement | null>
  closeNode: (nodeId: string) => Promise<void>
  onShowMessage?: (message: string, level: 'info' | 'warning' | 'error') => void
}): void {
  const { t } = useTranslation()
  const readDocument = useReadCanvasDocument()
  const readSelection = useReadCanvasSelection()
  const readUi = useReadCanvasUi()
  const closing = useRef(new Set<string>())
  useEffect(() => {
    if (!enabled) {
      return
    }
    let active = true
    const resolveCanvasFocus = (): string | null => {
      const selected = readSelection().nodeIds
      const focusedElement = document.activeElement?.closest('.react-flow__node')
      const focusedId = canvasRef.current?.contains(focusedElement ?? null)
        ? focusedElement?.getAttribute('data-id')
        : null
      // Terminal/editor input focus is independent of canvas multiselection.
      if (focusedId) {
        return focusedId
      }
      if (selected.length > 1) {
        onShowMessage?.(t('common.closeShortcutSelectWindow'), 'warning')
      }
      return selected.length === 1 ? selected[0] : null
    }
    const unsubscribe = window.opencoveApi?.lifecycle?.onApplicationShortcut?.(event => {
      if (event.type !== 'close-node') {
        return
      }
      // An open question waits for its answer: another press closes nothing, not even another window.
      if (readUi().nodeDeleteConfirmation) {
        return
      }
      const nodeId = event.target.kind === 'node' ? event.target.nodeId : resolveCanvasFocus()
      if (!nodeId) {
        return
      }
      const node = readDocument().nodes.find(item => item.id === nodeId && !item.hidden)
      if (!node || closing.current.has(nodeId)) {
        return
      }
      if (node.data.kind === 'document') {
        // The document owns save-before-close and conflict handling, including pending saves.
        const element = Array.from(
          canvasRef.current?.querySelectorAll('.react-flow__node') ?? [],
        ).find(item => item.getAttribute('data-id') === nodeId)
        element?.querySelector<HTMLButtonElement>('.document-node__close')?.click()
        return
      }
      const pending = closing.current
      pending.add(nodeId)
      void closeNode(nodeId)
        .catch(() => {
          if (active) {
            onShowMessage?.(t('common.closeShortcutFailed'), 'error')
          }
        })
        .finally(() => pending.delete(nodeId))
    })
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [enabled, canvasRef, readDocument, readSelection, readUi, closeNode, onShowMessage, t])
}
