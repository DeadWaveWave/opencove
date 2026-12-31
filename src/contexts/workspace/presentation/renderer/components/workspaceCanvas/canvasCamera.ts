import { useMemo } from 'react'
import type { Node, ReactFlowInstance } from '@xyflow/react'
import type { TerminalNodeData } from '../../types'
import { useCanvasShown } from '../../store/canvasStoreContext'
import { focusNodeInViewport } from './helpers'

type FlowInstance = ReactFlowInstance<Node<TerminalNodeData>>

/**
 * The camera of one canvas session (#821 item 5). React Flow has one instance for every workspace,
 * so a move that a callback of workspace A starts after an await, a frame or a timer lands on B's
 * camera once B is shown. Every move here does nothing, and resolves false, unless the session that
 * made the camera is shown when the move is made; the check is `useCanvasShown()`, which a round
 * trip A to B to A also turns false for the first A.
 *
 * Camera moves go through this, and `canvasCamera.confinement.guard.spec.ts` fails on a raw one in a file
 * that is not on its short list (gestures, the entry, a click handler of the shown canvas).
 */
export interface CanvasCamera {
  setViewport: FlowInstance['setViewport']
  setCenter: FlowInstance['setCenter']
  fitView: FlowInstance['fitView']
  fitBounds: FlowInstance['fitBounds']
  zoomTo: FlowInstance['zoomTo']
  /** Centers a window at the zoom the caller asks for; `focusNodeInViewport` through the check. */
  focusNode: (
    node: Pick<Node<TerminalNodeData>, 'position' | 'data'>,
    options?: Parameters<typeof focusNodeInViewport>[2],
  ) => void
}

export function useCanvasCamera(reactFlow: FlowInstance): CanvasCamera {
  const shown = useCanvasShown()
  return useMemo<CanvasCamera>(() => {
    const camera: CanvasCamera = {
      setViewport: (viewport, options) =>
        shown() ? reactFlow.setViewport(viewport, options) : Promise.resolve(false),
      setCenter: (x, y, options) =>
        shown() ? reactFlow.setCenter(x, y, options) : Promise.resolve(false),
      fitView: options => (shown() ? reactFlow.fitView(options) : Promise.resolve(false)),
      fitBounds: (bounds, options) =>
        shown() ? reactFlow.fitBounds(bounds, options) : Promise.resolve(false),
      zoomTo: (zoomLevel, options) =>
        shown() ? reactFlow.zoomTo(zoomLevel, options) : Promise.resolve(false),
      focusNode: (node, options) => {
        if (shown()) {
          focusNodeInViewport(camera, node, options)
        }
      },
    }
    return camera
  }, [reactFlow, shown])
}
