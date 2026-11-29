import { useEffect, useRef } from 'react'
import type { Node, ReactFlowInstance, Viewport } from '@xyflow/react'
import type { TerminalNodeData } from '../../../types'
import { useCanvasWorkspaceId } from '../../../store/canvasStoreContext'

/** The camera of one workspace, from before its preview started. */
interface CameraBeforePreview {
  readonly workspaceId: string
  readonly viewport: Viewport
}

/**
 * The settings slider for the focus-target zoom previews the zoom on the live canvas and puts the
 * camera back at release. React Flow owns the camera, so the preview zooms it directly and writes
 * no copy; the camera from before the preview is this hook's own memory, taken when the preview
 * starts and spent when it ends (#647 S8). The memory belongs to a workspace: a preview that spans
 * a switch gives the new workspace its own camera back, never the old one's (#647 S9).
 */
export function useFocusTargetZoomPreview({
  reactFlow,
  focusNodeTargetZoom,
  isPreviewing,
}: {
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>>
  focusNodeTargetZoom: number
  isPreviewing: boolean
}): void {
  const workspaceId = useCanvasWorkspaceId()
  const cameraBeforePreviewRef = useRef<CameraBeforePreview | null>(null)

  useEffect(() => {
    const cameraBeforePreview = cameraBeforePreviewRef.current

    if (!isPreviewing) {
      if (!cameraBeforePreview) {
        return
      }

      // A release always spends the memory, and restores only a camera of this workspace.
      cameraBeforePreviewRef.current = null
      if (cameraBeforePreview.workspaceId === workspaceId) {
        void reactFlow.setViewport(cameraBeforePreview.viewport, { duration: 0 })
      }
      return
    }

    // A tick that finds the memory of another workspace takes this workspace's camera first.
    if (cameraBeforePreview?.workspaceId !== workspaceId) {
      cameraBeforePreviewRef.current = { workspaceId, viewport: reactFlow.getViewport() }
    }

    void reactFlow.zoomTo(focusNodeTargetZoom, { duration: 0 })
  }, [focusNodeTargetZoom, isPreviewing, reactFlow, workspaceId])
}
