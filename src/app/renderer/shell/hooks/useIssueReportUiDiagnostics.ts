import { useEffect } from 'react'
import {
  captureCanvasGeometryDetails,
  captureWindowGeometryDetails,
  recordUiGeometryBreadcrumb,
  refreshReportedCanvasViewport,
} from '@contexts/issueReport/presentation/renderer/uiGeometryDiagnostics'
import { useAppStore, type AppStoreState } from '../store/useAppStore'

type WorkspaceViewport = AppStoreState['workspaces'][number]['viewport']

function readShownViewport(): { workspaceId: string | null; viewport: WorkspaceViewport | null } {
  const { activeWorkspaceId, workspaces } = useAppStore.getState()
  const workspace = workspaces.find(candidate => candidate.id === activeWorkspaceId)
  return { workspaceId: activeWorkspaceId, viewport: workspace?.viewport ?? null }
}

export function useIssueReportUiDiagnostics(): void {
  // The shown workspace's committed camera, recorded once per applied change (#647 S8). A switch
  // changes which camera is shown, not the camera, so it is no change.
  useEffect(() => {
    let shown = readShownViewport()
    refreshReportedCanvasViewport(shown.viewport)
    return useAppStore.subscribe(() => {
      const next = readShownViewport()
      const previous = shown
      shown = next
      if (next.workspaceId !== previous.workspaceId) {
        refreshReportedCanvasViewport(next.viewport)
        return
      }
      if (
        next.viewport === null ||
        previous.viewport === null ||
        (next.viewport.x === previous.viewport.x &&
          next.viewport.y === previous.viewport.y &&
          next.viewport.zoom === previous.viewport.zoom)
      ) {
        return
      }
      recordUiGeometryBreadcrumb('canvas-viewport-change', {
        x: next.viewport.x,
        y: next.viewport.y,
        zoom: next.viewport.zoom,
      })
    })
  }, [])

  useEffect(() => {
    let windowResizeCooldown: number | null = null
    const recordWindowResize = (): void => {
      if (windowResizeCooldown !== null) {
        return
      }
      recordUiGeometryBreadcrumb('window-resize', captureWindowGeometryDetails())
      windowResizeCooldown = window.setTimeout(() => {
        windowResizeCooldown = null
      }, 200)
    }

    recordUiGeometryBreadcrumb('window-geometry', captureWindowGeometryDetails())
    window.addEventListener('resize', recordWindowResize)
    let canvasResizeObserver: ResizeObserver | null = null
    let canvasResizeSettleTimer: number | null = null
    const connectCanvasObserver = (): boolean => {
      const canvas = document.querySelector('.workspace-canvas')
      if (!canvas) {
        return false
      }

      const recordCanvasGeometry = (): void => {
        recordUiGeometryBreadcrumb('canvas-geometry', captureCanvasGeometryDetails(canvas))
      }
      recordCanvasGeometry()
      if (typeof ResizeObserver !== 'undefined') {
        canvasResizeObserver = new ResizeObserver(() => {
          if (canvasResizeSettleTimer !== null) {
            window.clearTimeout(canvasResizeSettleTimer)
          }
          canvasResizeSettleTimer = window.setTimeout(() => {
            canvasResizeSettleTimer = null
            recordCanvasGeometry()
          }, 200)
        })
        canvasResizeObserver.observe(canvas)
      }
      return true
    }
    const canvasMountObserver = new MutationObserver(() => {
      if (connectCanvasObserver()) {
        canvasMountObserver.disconnect()
      }
    })
    if (!connectCanvasObserver()) {
      canvasMountObserver.observe(document.body, { childList: true, subtree: true })
    }
    return () => {
      window.removeEventListener('resize', recordWindowResize)
      if (windowResizeCooldown !== null) {
        window.clearTimeout(windowResizeCooldown)
      }
      if (canvasResizeSettleTimer !== null) {
        window.clearTimeout(canvasResizeSettleTimer)
      }
      canvasMountObserver.disconnect()
      canvasResizeObserver?.disconnect()
    }
  }, [])
}
