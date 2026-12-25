import { useCallback, useMemo, type RefObject } from 'react'
import { useStoreApi, type Node, type ReactFlowInstance } from '@xyflow/react'
import { useTranslation } from '@app/renderer/i18n'
import type { TerminalNodeData } from '../../../types'
import { EMPTY_CANVAS_COLLAPSE } from '../../../utils/canvasCollapse'
import { projectCanvasInteractionLayout } from '../../../utils/canvasInteractionLayout'
import { useReadCanvasDocument, useReadCanvasSelection } from '../../../store/canvasStoreContext'
import { useCanvasCollapseStore } from '../../../store/useCanvasCollapseStore'
import { useCanvasCamera } from '../canvasCamera'
import { resolveCoveredEdges } from '../collapse/fitCanvasPresentation'
import type { CanvasCameraCommands } from '../canvasCommands'
import {
  frameBounds,
  toCameraView,
  unionBounds,
  type CameraSize,
  type CameraView,
  type CanvasBounds,
  type CoveredEdges,
} from '../cameraFraming'
import { stepCameraHistory, toggleCameraZoom } from '../cameraHistory'
import { resolveWorkspaceCanvasViewportAnimation } from '../helpers'
import type { ShowWorkspaceCanvasMessage } from '../types'

const CAMERA_FLIGHT_MS = 220

/** The window that holds the keyboard focus, whether or not it is selected. */
export function resolveFocusedNodeId(canvas: HTMLElement | null): string | null {
  const element = document.activeElement?.closest('.react-flow__node') ?? null
  return element && canvas?.contains(element) ? element.getAttribute('data-id') : null
}

/**
 * Moving the camera on purpose: fitting everything or one window, and stepping through where it has
 * been. Everything is read when a command runs, so nothing here renders for a pan, a selection or a
 * write.
 */
export function useCanvasCameraCommands({
  workspaceId,
  canvasRef,
  reactFlow,
  onShowMessage,
}: {
  workspaceId: string
  canvasRef: RefObject<HTMLDivElement | null>
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>>
  onShowMessage?: ShowWorkspaceCanvasMessage
}): CanvasCameraCommands {
  const { t } = useTranslation()
  const flowStore = useStoreApi()
  const readDocument = useReadCanvasDocument()
  const readSelection = useReadCanvasSelection()
  const camera = useCanvasCamera(reactFlow)

  const readCamera = useCallback((): { view: CameraView; size: CameraSize } | null => {
    const { transform, width, height } = flowStore.getState()
    if (width <= 0 || height <= 0) {
      return null
    }
    const size = { width, height }
    return {
      size,
      view: toCameraView({ x: transform[0], y: transform[1], zoom: transform[2] }, size),
    }
  }, [flowStore])

  /** Windows and Spaces as they are drawn: a collapsed one is its card, a hidden one is not there. */
  const readRects = useCallback((): {
    windows: Map<string, CanvasBounds>
    spaces: Map<string, CanvasBounds>
  } => {
    const { nodes, spaces } = readDocument()
    const drawn = projectCanvasInteractionLayout(
      nodes,
      spaces,
      useCanvasCollapseStore.getState().workspaces[workspaceId] ?? EMPTY_CANVAS_COLLAPSE,
    )
    return {
      windows: new Map(
        drawn.nodes
          .filter(node => node.hidden !== true)
          .map(node => [
            node.id,
            { ...node.position, width: node.data.width, height: node.data.height },
          ]),
      ),
      spaces: new Map(
        drawn.spaces.flatMap(space => (space.rect ? [[space.id, space.rect] as const] : [])),
      ),
    }
  }, [readDocument, workspaceId])

  const flyTo = useCallback(
    (view: CameraView): void => {
      void camera.setCenter(view.x, view.y, {
        zoom: view.zoom,
        ...resolveWorkspaceCanvasViewportAnimation(CAMERA_FLIGHT_MS),
      })
    },
    [camera],
  )

  const zoomTo = useCallback(
    (key: string, bounds: CanvasBounds | null, covered?: CoveredEdges): void => {
      const now = readCamera()
      if (!now || !bounds) {
        return
      }
      flyTo(
        toggleCameraZoom(workspaceId, key, frameBounds(bounds, now.size, covered), now.view, {
          size: now.size,
          nowMs: performance.now(),
          durationMs: resolveWorkspaceCanvasViewportAnimation(CAMERA_FLIGHT_MS).duration,
        }),
      )
    },
    [flyTo, readCamera, workspaceId],
  )

  const zoomToFit = useCallback((): void => {
    const { windows, spaces } = readRects()
    zoomTo('all', unionBounds([...windows.values(), ...spaces.values()]), resolveCoveredEdges())
  }, [readRects, zoomTo])

  const zoomToWindow = useCallback(
    (nodeId: string): void => zoomTo(nodeId, readRects().windows.get(nodeId) ?? null),
    [readRects, zoomTo],
  )

  const zoomToSelection = useCallback((): void => {
    const selection = readSelection()
    // The window you type in, unless it is one of several that are selected together.
    const focusedNodeId = resolveFocusedNodeId(canvasRef.current)
    const selectedIds = [...selection.nodeIds, ...selection.spaceIds]
    if (focusedNodeId && !(selectedIds.length > 1 && selectedIds.includes(focusedNodeId))) {
      zoomToWindow(focusedNodeId)
      return
    }
    const { windows, spaces } = readRects()
    const rects = [
      ...selection.nodeIds.map(id => windows.get(id)),
      ...selection.spaceIds.map(id => spaces.get(id)),
    ].filter(rect => rect !== undefined)
    if (rects.length === 0) {
      onShowMessage?.(t('canvasNavigation.nothingSelected'), 'info')
      return
    }
    zoomTo(selectedIds.join(' '), unionBounds(rects))
  }, [canvasRef, onShowMessage, readRects, readSelection, t, zoomTo, zoomToWindow])

  const step = useCallback(
    (direction: -1 | 1): void => {
      const now = readCamera()
      const view = now ? stepCameraHistory(workspaceId, direction, now.view, now.size) : null
      if (view) {
        flyTo(view)
      }
    },
    [flyTo, readCamera, workspaceId],
  )

  return useMemo(
    () => ({
      zoomToFit,
      zoomToWindow,
      zoomToSelection,
      back: () => step(-1),
      forward: () => step(1),
    }),
    [step, zoomToFit, zoomToSelection, zoomToWindow],
  )
}
