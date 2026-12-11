import { findNewSiblingSpaceOverlaps } from '../../../space/application'
import { createAppError } from '../../../../shared/errors/appError'
import type { NodeControlWorkspace } from './nodeControlState'
import { nodeNearSpaceRects } from './nodeNearSpaceRects'

export const SPACE_OVERLAP_WARNING = 'space_overlap'

export type NodeLayoutWarning = typeof SPACE_OVERLAP_WARNING

/**
 * Canvas layout guard for every node write. A Space without a stored rectangle is compared by the
 * bounds derived from its members, so seeding that rectangle during growth is not a new overlap.
 * Explicit geometry is refused unless the caller allowed the overlap; automatic placement only
 * warns, because the solver already preferred slots that avoid one.
 */
export function guardNodeLayout(options: {
  before: NodeControlWorkspace
  after: NodeControlWorkspace
  explicit: boolean
  allowOverlap?: boolean
  next?: (spaceIds: string[]) => string[]
}): NodeLayoutWarning[] {
  const derived = nodeNearSpaceRects(options.before)
  const overlaps = findNewSiblingSpaceOverlaps(
    options.before.spaces.map(space => ({ ...space, rect: space.rect ?? derived.get(space.id) })),
    options.after.spaces,
  )
  if (!overlaps.length) {
    return []
  }
  if (!options.explicit || options.allowOverlap) {
    return [SPACE_OVERLAP_WARNING]
  }
  const names = new Map(options.after.spaces.map(space => [space.id, space.name]))
  const label = (id: string) => `${JSON.stringify(names.get(id) ?? id)} (${id})`
  const first = overlaps[0]
  throw createAppError('layout.would_overlap', {
    debugMessage:
      `These coordinates would make Space ${label(first.spaceId)} overlap its sibling Space ${label(first.otherSpaceId)}` +
      `${overlaps.length > 1 ? ` (and ${overlaps.length - 1} more pair${overlaps.length > 2 ? 's' : ''})` : ''}. ` +
      'Coordinates never change which Space a node belongs to. Nothing was changed.',
    details: {
      reason: 'sibling_space_overlap',
      overlaps,
      next:
        options.next?.([...new Set(overlaps.flatMap(pair => [pair.spaceId, pair.otherSpaceId]))]) ??
        [],
    },
  })
}
