import type { WorkspaceSpaceState } from '../../types'
import type { SpaceVisual } from './types'

/** What the Space overlay draws: the Spaces that have a rect. The flow host derives it. */
export function resolveSpaceVisuals(spaces: readonly WorkspaceSpaceState[]): SpaceVisual[] {
  return spaces
    .map(space => {
      const rect = space.rect
      if (!rect) {
        return null
      }

      return {
        id: space.id,
        name: space.name,
        directoryPath: space.directoryPath,
        targetMountId: space.targetMountId,
        parentSpaceId: space.parentSpaceId ?? null,
        boundary: space.boundary ?? null,
        sortOrder: space.sortOrder ?? 0,
        labelColor: space.labelColor,
        rect,
        hasExplicitRect: true,
      }
    })
    .filter((item): item is SpaceVisual => item !== null)
}
