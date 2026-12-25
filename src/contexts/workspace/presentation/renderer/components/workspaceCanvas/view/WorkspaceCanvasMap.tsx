import React from 'react'
import { MiniMap, useReactFlow, useStoreApi, type Edge, type Node } from '@xyflow/react'
import { useTranslation } from '@app/renderer/i18n'
import type { TerminalNodeData } from '../../../types'
import { useCanvasCamera } from '../canvasCamera'
import { resolveWorkspaceCanvasViewportAnimation } from '../helpers'
import { resolveWorkspaceMinimapNodeColor } from '../minimap'

/** The drawing's own size; it scales to the width it is given. */
const MAP_SIZE = { width: 236, height: 128 }
const DRAG_THRESHOLD = 3

interface MapDrag {
  pointerId: number
  startX: number
  startY: number
  moved: boolean
  /** Screen to canvas, as it was at the press: the map rescales while the view leaves its edges. */
  toFlow: DOMMatrix
  /** From the point under the pointer to the view's centre, so a grabbed frame does not jump. */
  offset: { x: number; y: number }
}

/** The map of the canvas: press to go there, drag to move the view, scroll to zoom. */
export function WorkspaceCanvasMap(): React.JSX.Element {
  const { t } = useTranslation()
  const reactFlow = useReactFlow<Node<TerminalNodeData>, Edge>()
  const flowStore = useStoreApi()
  const camera = useCanvasCamera(reactFlow)
  const dragRef = React.useRef<MapDrag | null>(null)

  const centerOn = (
    drag: MapDrag,
    event: React.PointerEvent,
    animation?: ReturnType<typeof resolveWorkspaceCanvasViewportAnimation>,
  ): void => {
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(drag.toFlow)
    void camera.setCenter(point.x + drag.offset.x, point.y + drag.offset.y, {
      ...animation,
      zoom: reactFlow.getZoom(),
    })
  }

  return (
    <div
      className="workspace-canvas-map"
      onPointerDown={event => {
        const toFlow = event.currentTarget.querySelector('svg')?.getScreenCTM()?.inverse()
        if (event.button !== 0 || !toFlow) {
          return
        }
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        const { transform, width, height } = flowStore.getState()
        const [x, y, zoom] = transform
        const center = { x: (width / 2 - x) / zoom, y: (height / 2 - y) / zoom }
        const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(toFlow)
        const offset = { x: center.x - point.x, y: center.y - point.y }
        const grabsFrame =
          Math.abs(offset.x) <= width / zoom / 2 && Math.abs(offset.y) <= height / zoom / 2
        dragRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          moved: false,
          toFlow,
          offset: grabsFrame ? offset : { x: 0, y: 0 },
        }
      }}
      onPointerMove={event => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) {
          return
        }
        drag.moved ||=
          Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= DRAG_THRESHOLD
        if (drag.moved) {
          centerOn(drag, event)
        }
      }}
      onPointerUp={event => {
        const drag = dragRef.current
        dragRef.current = null
        if (drag && drag.pointerId === event.pointerId && !drag.moved) {
          centerOn(
            { ...drag, offset: { x: 0, y: 0 } },
            event,
            resolveWorkspaceCanvasViewportAnimation(180),
          )
        }
      }}
      onPointerCancel={() => {
        dragRef.current = null
      }}
    >
      <MiniMap
        className="workspace-canvas__minimap"
        style={MAP_SIZE}
        ariaLabel={t('canvasNavigator.map')}
        zoomable
        nodeColor={resolveWorkspaceMinimapNodeColor}
        nodeBorderRadius={0}
      />
    </div>
  )
}
