import { useEffect, type RefObject } from 'react'
import { useReactFlow, type Edge, type Node } from '@xyflow/react'
import type { TerminalNodeData } from '../../../types'
import { useCanvasUiCommands, useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { focusNodeInViewport } from '../helpers'
import { areWindowsCards, FAR_VIEW_FLY_MIN_ZOOM } from '../view/canvasLod'

/**
 * Brings a window a creator asked to focus into view. React Flow cannot accept viewport updates
 * until its pan/zoom instance exists, so the request stays pending (in the canvas store of this
 * workspace) until initialization, and is retried when the window appears in the document. The
 * request is spent once the camera has been asked to move. The zoom stays, unless windows are drawn
 * as cards at it: a new window is there to be used.
 */
export function useCreatedNodeFocus(
  pendingNodeFocusId: string | null,
  nodes: Node<TerminalNodeData>[],
  canvasRef: RefObject<HTMLDivElement | null>,
): void {
  const reactFlow = useReactFlow<Node<TerminalNodeData>, Edge>()
  const readDocument = useReadCanvasDocument()
  const { clearPendingNodeFocus } = useCanvasUiCommands()

  useEffect(() => {
    if (!pendingNodeFocusId || !reactFlow.viewportInitialized) {
      return
    }

    const targetNode =
      readDocument().nodes.find(node => node.id === pendingNodeFocusId) ??
      reactFlow.getNode?.(pendingNodeFocusId) ??
      null

    if (!targetNode) {
      return
    }

    const viewport = reactFlow.getViewport?.() ?? null
    const zoom = viewport && Number.isFinite(viewport.zoom) && viewport.zoom > 0 ? viewport.zoom : 1

    focusNodeInViewport(reactFlow, targetNode, {
      duration: 180,
      zoom: areWindowsCards(canvasRef.current) ? Math.max(zoom, FAR_VIEW_FLY_MIN_ZOOM) : zoom,
    })

    const settleTimer = window.setTimeout(() => {
      clearPendingNodeFocus(pendingNodeFocusId)
    }, 0)

    return () => {
      window.clearTimeout(settleTimer)
    }
  }, [canvasRef, clearPendingNodeFocus, nodes, pendingNodeFocusId, reactFlow, readDocument])
}
