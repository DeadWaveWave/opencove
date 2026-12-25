import { useLayoutEffect } from 'react'
import { useStoreApi } from '@xyflow/react'
import { useCanvasDocumentCommands, useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { CANVAS_PENDING_WRITES_FLUSH_EVENT } from '../../../utils/persistence/pendingWritesFlushEvent'
import { toCameraView } from '../cameraFraming'
import { recordSettledCamera } from '../cameraHistory'
import { VIEWPORT_INTERACTION_SETTLE_MS } from '../constants'

/**
 * The one writer of the committed viewport (#647 S8). React Flow owns the live camera; this writes
 * it to the workspace of this render once it has been still for VIEWPORT_INTERACTION_SETTLE_MS, and
 * writes a pending camera when the canvas leaves the workspace or the shell is about to persist.
 *
 * It writes the camera as React Flow holds it when the commit runs, never an event's payload. A
 * layout effect, so that on a switch A's cleanup runs before B's entry moves the camera: A's camera
 * is written to A, and A's timer dies with A's session. The timer and the last camera are
 * effect-local; nothing here is a ref.
 *
 * Being the one place that sees the camera come to rest, it also records it for back and forward.
 */
export function useCanvasViewportCommit({
  workspaceId,
  suspended,
}: {
  workspaceId: string
  suspended: boolean
}): void {
  const flowStore = useStoreApi()
  const { commitViewport } = useCanvasDocumentCommands()
  const readDocument = useReadCanvasDocument()

  useLayoutEffect(() => {
    let timer: number | null = null
    let last = flowStore.getState().transform

    const commit = (flush: boolean): void => {
      if (timer !== null) {
        window.clearTimeout(timer)
      }
      timer = null
      const { transform, width, height } = flowStore.getState()
      const [x, y, zoom] = transform
      const viewport = { x, y, zoom }
      if (width > 0 && height > 0) {
        const size = { width, height }
        recordSettledCamera(
          workspaceId,
          toCameraView(viewport, size),
          toCameraView(readDocument().viewport, size),
          size,
        )
      }
      commitViewport(viewport, { flush })
    }

    // React Flow replaces `transform` on every d3 `zoom` event, an equal camera included (the
    // switch's stop at the live position emits one), so the comparison is by value.
    const unsubscribe = flowStore.subscribe(({ transform }) => {
      const moved = transform[0] !== last[0] || transform[1] !== last[1] || transform[2] !== last[2]
      last = transform
      if (!moved || suspended) {
        return
      }
      if (timer !== null) {
        window.clearTimeout(timer)
      }
      timer = window.setTimeout(() => commit(false), VIEWPORT_INTERACTION_SETTLE_MS)
    })

    const beforePersist = (): void => {
      if (timer !== null) {
        commit(true)
      }
    }
    window.addEventListener(CANVAS_PENDING_WRITES_FLUSH_EVENT, beforePersist)

    return () => {
      unsubscribe()
      window.removeEventListener(CANVAS_PENDING_WRITES_FLUSH_EVENT, beforePersist)
      if (timer !== null) {
        // Leaving this workspace (switch, unmount, suspension): write what is pending to it.
        commit(false)
      }
    }
  }, [flowStore, commitViewport, readDocument, suspended, workspaceId])
}
