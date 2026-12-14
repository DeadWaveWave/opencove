import type { NodeNearPlacement, NodeNearSide } from '../../../../shared/contracts/dto/nodeControl'
import type { NodeControlNode } from './nodeControlState'

type Rect = { x: number; y: number; width: number; height: number }

const rectOf = (node: NodeControlNode): Rect => ({
  ...node.position,
  width: node.width,
  height: node.height,
})

/**
 * Where `rect` lies relative to `anchor`, as a person reads the canvas: directly beside or
 * above/below when they share a row or a column, otherwise the diagonal it lies in. A rectangle
 * that overlaps the anchor (explicit geometry only) is reported on the side of its centre.
 */
export function sideOfAnchor(anchor: Rect, rect: Rect): NodeNearSide {
  const sharesRow = rect.y < anchor.y + anchor.height && anchor.y < rect.y + rect.height
  const sharesColumn = rect.x < anchor.x + anchor.width && anchor.x < rect.x + rect.width
  const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  const horizontal =
    rect.x >= anchor.x + anchor.width ||
    (!(rect.x + rect.width <= anchor.x) && centre.x >= anchor.x + anchor.width / 2)
      ? 'right'
      : 'left'
  const vertical =
    rect.y >= anchor.y + anchor.height ||
    (!(rect.y + rect.height <= anchor.y) && centre.y >= anchor.y + anchor.height / 2)
      ? 'below'
      : 'above'
  if (sharesRow && !sharesColumn) {
    return horizontal
  }
  if (sharesColumn && !sharesRow) {
    return vertical
  }
  if (sharesRow && sharesColumn) {
    const dx = Math.abs(centre.x - (anchor.x + anchor.width / 2)) / anchor.width
    const dy = Math.abs(centre.y - (anchor.y + anchor.height / 2)) / anchor.height
    return dx >= dy ? horizontal : vertical
  }
  return `${vertical}-${horizontal}`
}

/** What `node create --near` reports: the anchor and the side the new node landed on. */
export function nodeNearPlacement(
  anchor: NodeControlNode,
  node: NodeControlNode,
): NodeNearPlacement {
  const a = rectOf(anchor)
  const b = rectOf(node)
  const dx = Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width))
  const dy = Math.max(0, b.y - (a.y + a.height), a.y - (b.y + b.height))
  return {
    near: { id: anchor.id, kind: 'node', name: anchor.title },
    side: sideOfAnchor(a, b),
    distance: Math.round(Math.hypot(dx, dy)),
  }
}
