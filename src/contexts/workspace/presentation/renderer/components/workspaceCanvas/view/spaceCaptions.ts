import type { WorkspaceSpaceRect } from '../../../types'

interface SpaceBounds {
  id: string
  rect: WorkspaceSpaceRect
}

/**
 * How far each Space's caption may rise above the Space before it would enter another one, in
 * canvas px: down from the nearest Space above within its own columns, or from the top of a Space
 * that contains it, so a child's name stays inside its parent. With less room than a caption needs,
 * CSS sinks it onto, then into, its own frame. Only Spaces that have something above them get an
 * entry. Depends on the layout alone, never on zoom, so it is computed when Spaces move rather than
 * on every zoom step.
 */
export function resolveSpaceCaptionHeadroom(spaces: readonly SpaceBounds[]): Map<string, number> {
  const headroom = new Map<string, number>()
  for (const { id, rect } of spaces) {
    const left = rect.x
    const right = rect.x + rect.width
    const top = rect.y
    let ceiling = Number.NEGATIVE_INFINITY
    for (const other of spaces) {
      if (other.id === id) {
        continue
      }
      const box = other.rect
      if (box.x >= right || box.x + box.width <= left || box.y >= top) {
        continue
      }
      const bottom = box.y + box.height
      ceiling = Math.max(ceiling, bottom <= top ? bottom : box.y)
    }
    if (Number.isFinite(ceiling)) {
      headroom.set(id, top - ceiling)
    }
  }
  return headroom
}
