import { useEffect, useRef, type RefObject } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { useReadCanvasDocument, useReadCanvasSelection } from '../../../store/canvasStoreContext'
import { isTerminalDomTarget } from '../domTargets'
import { resolveFocusedNodeId } from './useCanvasCameraCommands'
import { isCanvasBlocked } from './useShortcuts.scope'

/**
 * The close key that Main leaves to the page. On Windows and Linux Ctrl+W deletes a word in a
 * terminal, so the terminal that has the focus keeps it. macOS closes with Cmd+W, in Main.
 */
function isPageCloseKey(event: KeyboardEvent, platform: string | undefined): boolean {
  return (
    platform !== 'darwin' &&
    event.key.toLowerCase() === 'w' &&
    event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.isComposing &&
    !isTerminalDomTarget(event.target)
  )
}

export function useCloseSelectedNodeShortcut({
  enabled,
  platform,
  canvasRef,
  closeNode,
  onShowMessage,
}: {
  enabled: boolean
  platform: string | undefined
  canvasRef: RefObject<HTMLDivElement | null>
  closeNode: (nodeId: string) => Promise<void>
  onShowMessage?: (message: string, level: 'info' | 'warning' | 'error') => void
}): void {
  const { t } = useTranslation()
  const readDocument = useReadCanvasDocument()
  const readSelection = useReadCanvasSelection()
  const closing = useRef(new Set<string>())
  useEffect(() => {
    if (!enabled) {
      return
    }
    let active = true
    const closeTarget = (): void => {
      // The key again, while its own question is open, is not about another window.
      if (canvasRef.current && isCanvasBlocked(canvasRef.current)) {
        return
      }
      const selected = readSelection().nodeIds
      // Terminal/editor input focus is independent of canvas multiselection.
      const nodeId =
        resolveFocusedNodeId(canvasRef.current) ?? (selected.length === 1 ? selected[0] : null)
      if (!nodeId) {
        if (selected.length > 1) {
          onShowMessage?.(t('common.closeShortcutSelectWindow'), 'warning')
        }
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
    }
    const unsubscribe = window.opencoveApi?.lifecycle?.onApplicationShortcut?.(event => {
      if (event === 'close-selected-node') {
        closeTarget()
      }
    })
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (!isPageCloseKey(event, platform)) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) {
        closeTarget()
      }
    }
    document.addEventListener('keydown', handleKeyDown, { capture: true })
    return () => {
      active = false
      unsubscribe?.()
      document.removeEventListener('keydown', handleKeyDown, { capture: true })
    }
  }, [enabled, platform, canvasRef, readDocument, readSelection, closeNode, onShowMessage, t])
}
