import { resolveCanonicalNodeSize } from './workspaceNodeSizing'

export interface WorkspaceSpaceRect {
  x: number
  y: number
  width: number
  height: number
}

export const SPACE_NODE_PADDING = 24
/**
 * The room an arrange keeps between a Space and the Space under it, for the lower one's caption,
 * which straddles its frame's top edge: stacked Spaces stay a caption apart instead of touching.
 */
export const SPACE_CAPTION_CLEARANCE_PX = 20
export const SPACE_MIN_SIZE = (() => {
  const terminalSize = resolveCanonicalNodeSize({ kind: 'terminal', bucket: 'regular' })
  return {
    width: terminalSize.width + SPACE_NODE_PADDING * 2,
    height: terminalSize.height + SPACE_NODE_PADDING * 2,
  }
})()

export function computeSpaceRectFromNodes(
  nodes: Array<{ x: number; y: number; width: number; height: number }>,
  /** The smallest the Space may be: a terminal's room, or nothing for a Space of only cards. */
  minSize: { width: number; height: number } = SPACE_MIN_SIZE,
): WorkspaceSpaceRect {
  if (nodes.length === 0) {
    return { x: 0, y: 0, width: SPACE_MIN_SIZE.width, height: SPACE_MIN_SIZE.height }
  }

  const minX = Math.min(...nodes.map(node => node.x))
  const minY = Math.min(...nodes.map(node => node.y))
  const maxX = Math.max(...nodes.map(node => node.x + node.width))
  const maxY = Math.max(...nodes.map(node => node.y + node.height))

  return {
    x: minX - SPACE_NODE_PADDING,
    y: minY - SPACE_NODE_PADDING,
    width: Math.max(minSize.width, maxX - minX + SPACE_NODE_PADDING * 2),
    height: Math.max(minSize.height, maxY - minY + SPACE_NODE_PADDING * 2),
  }
}
