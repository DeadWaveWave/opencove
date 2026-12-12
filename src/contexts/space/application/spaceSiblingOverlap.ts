import type { RectLike } from './spaceContainment'

export interface SpaceOverlapRecord {
  id: string
  parentSpaceId?: string | null
  rect?: RectLike | null
}

export interface SpaceOverlapPair {
  spaceId: string
  otherSpaceId: string
}

/** Positive-area intersection; shared edges are not an overlap. */
export function rectsOverlap(a: RectLike, b: RectLike): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

function overlappingSiblingKeys(
  spaces: readonly SpaceOverlapRecord[],
): Map<string, SpaceOverlapPair> {
  const pairs = new Map<string, SpaceOverlapPair>()
  const byParent = new Map<string | null, SpaceOverlapRecord[]>()
  for (const space of spaces) {
    if (!space.rect) {
      continue
    }
    const parent = space.parentSpaceId ?? null
    byParent.set(parent, [...(byParent.get(parent) ?? []), space])
  }
  for (const siblings of byParent.values()) {
    for (let i = 0; i < siblings.length; i++) {
      for (let j = i + 1; j < siblings.length; j++) {
        if (rectsOverlap(siblings[i].rect!, siblings[j].rect!)) {
          const [spaceId, otherSpaceId] = [siblings[i].id, siblings[j].id].toSorted()
          pairs.set(`${spaceId}\u0000${otherSpaceId}`, { spaceId, otherSpaceId })
        }
      }
    }
  }
  return pairs
}

/**
 * Sibling Spaces (same parent, or both top-level) whose rectangles overlap after a change but did
 * not before it. Parent/child containment is never an overlap; Spaces without a rectangle have no
 * geometry and never overlap. Pairs are ordered by Space ID for stable diagnostics.
 */
export function findNewSiblingSpaceOverlaps(
  before: readonly SpaceOverlapRecord[],
  after: readonly SpaceOverlapRecord[],
): SpaceOverlapPair[] {
  const existing = overlappingSiblingKeys(before)
  return [...overlappingSiblingKeys(after)]
    .filter(([key]) => !existing.has(key))
    .map(([, pair]) => pair)
    .toSorted((a, b) =>
      a.spaceId === b.spaceId
        ? a.otherSpaceId.localeCompare(b.otherSpaceId)
        : a.spaceId.localeCompare(b.spaceId),
    )
}
