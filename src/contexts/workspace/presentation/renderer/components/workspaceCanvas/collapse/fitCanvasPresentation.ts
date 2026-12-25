import type { Node, ReactFlowInstance, FitViewOptions } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceSpaceState } from '../../../types'
import type { CanvasCollapseState } from '../../../utils/canvasCollapse'
import { projectCanvasInteractionLayout } from '../../../utils/canvasInteractionLayout'
import { FRAME_MARGIN_PX, type CoveredEdges } from '../cameraFraming'

/** From a floating control to the nearest window. */
const FLOATING_MARGIN = 16

type FitPadding = Record<'top' | 'right' | 'bottom' | 'left', `${number}px`>

/**
 * What floats over the canvas now, past the margin a fit keeps anyway: the tools and the selection
 * bar along the bottom, and the navigator in its corner, which costs either a strip along the
 * bottom or one along the right, whichever leaves the windows more room.
 */
export function resolveCoveredEdges(): CoveredEdges {
  const chrome = document.querySelector('.workspace-canvas-chrome')
  const canvas = chrome?.getBoundingClientRect()
  const center = chrome?.querySelector('.workspace-canvas-chrome__center')?.getBoundingClientRect()
  const corner = chrome?.querySelector('.workspace-canvas-chrome__corner')?.getBoundingClientRect()
  let right = FRAME_MARGIN_PX
  let bottom = FRAME_MARGIN_PX
  if (canvas && center && center.height > 0) {
    bottom = Math.max(bottom, canvas.bottom - center.top + FLOATING_MARGIN)
  }
  if (canvas && corner && corner.height > 0) {
    const strip = canvas.bottom - corner.top + FLOATING_MARGIN
    const column = canvas.right - corner.left + FLOATING_MARGIN
    if (strip / canvas.height <= column / canvas.width) {
      bottom = Math.max(bottom, strip)
    } else {
      right = Math.max(right, column)
    }
  }
  return {
    right: Math.round(right) - FRAME_MARGIN_PX,
    bottom: Math.round(bottom) - FRAME_MARGIN_PX,
  }
}

/** Room around a fitted canvas, so that no window ends up under what floats there. */
export function resolveCanvasFitPadding(): FitPadding {
  const covered = resolveCoveredEdges()
  return {
    top: `${FRAME_MARGIN_PX}px`,
    right: `${FRAME_MARGIN_PX + covered.right}px`,
    bottom: `${FRAME_MARGIN_PX + covered.bottom}px`,
    left: `${FRAME_MARGIN_PX}px`,
  }
}

export function fitCanvasPresentation(
  reactFlow: Pick<ReactFlowInstance<Node<TerminalNodeData>>, 'fitView' | 'fitBounds'>,
  nodes: Node<TerminalNodeData>[],
  spaces: WorkspaceSpaceState[],
  collapse: CanvasCollapseState,
  options: FitViewOptions<Node<TerminalNodeData>> = {},
): void {
  if (!spaces.some(space => collapse.collapsedSpaceIds[space.id])) {
    void reactFlow.fitView({ padding: resolveCanvasFitPadding(), ...options })
    return
  }
  const presented = projectCanvasInteractionLayout(nodes, spaces, collapse)
  const rects = [
    ...presented.nodes
      .filter(node => !node.hidden)
      .map(node => ({ ...node.position, width: node.data.width, height: node.data.height })),
    ...presented.spaces
      .filter(space => collapse.collapsedSpaceIds[space.id] && space.rect)
      .map(space => space.rect!),
  ]
  if (!rects.length) {
    return
  }
  const x = Math.min(...rects.map(rect => rect.x))
  const y = Math.min(...rects.map(rect => rect.y))
  const width = Math.max(...rects.map(rect => rect.x + rect.width)) - x
  const height = Math.max(...rects.map(rect => rect.y + rect.height)) - y
  void reactFlow.fitBounds(
    { x, y, width, height },
    {
      // It takes the paddings `fitView` takes; only its type still asks for a number.
      padding: resolveCanvasFitPadding() as unknown as number,
      duration: options.duration,
    },
  )
}
