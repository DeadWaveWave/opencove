import type { LabelColor } from '@shared/types/labelColor'
import type { WorkspaceSpaceRect } from '../../../types'
import type { SpaceVisual } from '../types'

/** One Space name in far view, in canvas coordinates: the Space's top edge and its width. */
export interface FarSpaceLabel {
  id: string
  name: string
  labelColor: LabelColor | null
  x: number
  y: number
  width: number
  /**
   * How far the name may rise above the Space before it would enter another Space, in canvas px;
   * null when nothing is above it. Short headroom sinks the name onto, then into, its own frame.
   */
  headroom: number | null
}

interface SpaceBounds {
  id: string
  rect: WorkspaceSpaceRect
}

/**
 * The free height above each Space's top edge, within the Space's own columns: down from the
 * nearest Space above, or from the top of a Space that contains it, so a child's name stays inside
 * its parent. Only Spaces that have something above them get an entry. Depends on the layout
 * alone, never on zoom, so it is computed when Spaces move rather than on every zoom step.
 */
export function resolveFarSpaceLabelHeadroom(spaces: readonly SpaceBounds[]): Map<string, number> {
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

/** Each Space at the frame it is drawn with (a drag preview when there is one). */
export function buildFarSpaceLabels(
  spaces: readonly SpaceVisual[],
  framePreview: ReadonlyMap<string, WorkspaceSpaceRect> | null,
): FarSpaceLabel[] {
  const bounds = spaces.map(space => ({
    id: space.id,
    rect: framePreview?.get(space.id) ?? space.rect,
  }))
  const headroom = resolveFarSpaceLabelHeadroom(bounds)
  return spaces.map((space, index) => {
    const { rect } = bounds[index]!
    return {
      id: space.id,
      name: space.name,
      labelColor: space.labelColor,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      headroom: headroom.get(space.id) ?? null,
    }
  })
}
