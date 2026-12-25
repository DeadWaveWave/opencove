import type { Node } from '@xyflow/react'
import type { TerminalNodeData } from '../../../../types'
import { subscribeWindowSignal } from '../windowSignals/windowSignalEvents'
import { projectPixelNodeFrame, readPixelViewport, type PixelGeometryNode } from './geometry'
import type { PixelTheme } from './renderer'
import { createPixelSparks } from './sparks'

/** Throws sparks off a window whose run ended or failed; it never infers either itself. */
export function createPixelSignalSparks({
  enabled,
  readScene,
  invalidate,
}: {
  enabled: () => boolean
  readScene: () => {
    nodes: Node<TerminalNodeData>[]
    theme: PixelTheme
    state: {
      transform: [number, number, number]
      width: number
      height: number
      nodeLookup: ReadonlyMap<string, PixelGeometryNode>
    }
  }
  invalidate: () => void
}) {
  const field = createPixelSparks()
  const unsubscribe = subscribeWindowSignal(({ kind, nodeId }) => {
    if (!enabled()) {
      return
    }
    const { nodes, state, theme } = readScene()
    const node = nodes.find(candidate => candidate.id === nodeId)
    const viewport = readPixelViewport(state)
    if (!node || node.data.collapsePresentation?.collapsed || viewport.zoom <= 0) {
      return
    }
    const frame = projectPixelNodeFrame(node, state.nodeLookup, viewport, 0)
    if (!frame) {
      return
    }
    field.spawn(
      kind,
      {
        x: (frame.rect.x - viewport.x) / viewport.zoom,
        y: (frame.rect.y - viewport.y) / viewport.zoom,
        width: frame.rect.width / viewport.zoom,
        height: frame.rect.height / viewport.zoom,
      },
      kind === 'fail' ? theme.danger : theme.done,
      performance.now(),
    )
    invalidate()
  })
  return {
    sample: (now: number) => field.sample(now),
    clear: () => field.clear(),
    dispose: () => {
      field.clear()
      unsubscribe()
    },
  }
}
