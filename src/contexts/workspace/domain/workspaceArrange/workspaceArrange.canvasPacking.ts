import type { Rect } from './workspaceArrange.flowPacking'
import {
  computeBoundingRect,
  resolveDensePacking,
  resolveFlowPacking,
} from './workspaceArrange.flowPacking'
import type { WorkspaceArrangeItem } from './workspaceArrange.ordering'

/** How many evenly spaced row widths a section tries between its widest item and a single row. */
const SECTION_WRAP_WIDTH_SWEEP_STEPS = 24

export interface PlacementCandidate {
  placements: Map<string, { x: number; y: number }>
  bounding: Rect
}

/**
 * The width a layout needs once it is fit to a viewport of `targetAspect`: whichever of its width or
 * its aspect-scaled height binds. The zoom that shows the whole layout is inversely proportional to
 * it, so a smaller extent is a layout read larger, whatever its own aspect ratio.
 */
export function resolveViewportFitExtent(
  size: { width: number; height: number },
  targetAspect: number,
): number {
  const safeAspect = Number.isFinite(targetAspect) && targetAspect > 0 ? targetAspect : 16 / 9
  return Math.max(size.width, size.height * safeAspect)
}

export function resolveAspectPenalty(aspect: number, targetAspect: number): number {
  if (!Number.isFinite(aspect) || aspect <= 0) {
    return Number.POSITIVE_INFINITY
  }

  if (!Number.isFinite(targetAspect) || targetAspect <= 0) {
    return 0
  }

  return Math.abs(Math.log(aspect / targetAspect))
}

export function resolveSectionWrapWidthCandidates({
  items,
  wrapWidth,
  gap,
  targetAspect,
}: {
  items: WorkspaceArrangeItem[]
  wrapWidth: number
  gap: number
  targetAspect: number
}): number[] {
  if (items.length === 0) {
    return []
  }

  const maxItemWidth = Math.max(...items.map(item => item.rect.width))
  const totalArea = items.reduce((sum, item) => sum + item.rect.width * item.rect.height, 0)
  const totalWidth =
    items.reduce((sum, item) => sum + item.rect.width, 0) + Math.max(0, items.length - 1) * gap
  const safeAspect = Number.isFinite(targetAspect) && targetAspect > 0 ? targetAspect : 16 / 9
  const estimatedWidth = Math.round(
    Math.sqrt(Math.max(totalArea, maxItemWidth * maxItemWidth) * safeAspect),
  )

  const candidates = new Set<number>()
  const addCandidate = (value: number) => {
    if (!Number.isFinite(value)) {
      return
    }

    candidates.add(Math.max(maxItemWidth, Math.round(value)))
  }

  addCandidate(maxItemWidth)
  addCandidate(wrapWidth)
  addCandidate(estimatedWidth)
  addCandidate(estimatedWidth * 0.85)
  addCandidate(estimatedWidth * 1.15)
  addCandidate(totalWidth)
  // A sweep across every width between one column and one row, so a section is not limited to
  // the few widths its own aspect suggests: the canvas composes sections and needs the others.
  for (let step = 1; step < SECTION_WRAP_WIDTH_SWEEP_STEPS; step += 1) {
    addCandidate(
      maxItemWidth + ((totalWidth - maxItemWidth) * step) / SECTION_WRAP_WIDTH_SWEEP_STEPS,
    )
  }

  let runningRowWidth = 0
  for (const [index, item] of items.entries()) {
    runningRowWidth += item.rect.width
    if (index > 0) {
      runningRowWidth += gap
    }
    addCandidate(runningRowWidth)
  }

  return [...candidates].sort((left, right) => left - right)
}

function createPlacementCandidate(
  items: WorkspaceArrangeItem[],
  placements: Map<string, { x: number; y: number }>,
): PlacementCandidate {
  return {
    placements,
    bounding: computePlacedBoundingRect(items, placements) ?? { x: 0, y: 0, width: 0, height: 0 },
  }
}

function serializePlacementCandidate(candidate: PlacementCandidate): string {
  const placements = [...candidate.placements.entries()]
    .sort(([leftId], [rightId]) => leftId.localeCompare(rightId))
    .map(([id, placement]) => `${id}:${placement.x},${placement.y}`)
    .join('|')

  return [
    candidate.bounding.x,
    candidate.bounding.y,
    candidate.bounding.width,
    candidate.bounding.height,
    placements,
  ].join(';')
}

export function dedupePlacementCandidates(candidates: PlacementCandidate[]): PlacementCandidate[] {
  const unique = new Map<string, PlacementCandidate>()

  for (const candidate of candidates) {
    const key = serializePlacementCandidate(candidate)
    if (!unique.has(key)) {
      unique.set(key, candidate)
    }
  }

  return [...unique.values()]
}

export function translatePlacementCandidate(
  candidate: PlacementCandidate,
  offset: { x: number; y: number },
): PlacementCandidate {
  const placements = new Map(
    [...candidate.placements.entries()].map(([id, placement]) => [
      id,
      {
        x: placement.x + offset.x,
        y: placement.y + offset.y,
      },
    ]),
  )

  return {
    placements,
    bounding: {
      x: candidate.bounding.x + offset.x,
      y: candidate.bounding.y + offset.y,
      width: candidate.bounding.width,
      height: candidate.bounding.height,
    },
  }
}

function createEmptyPlacementCandidate(): PlacementCandidate {
  return {
    placements: new Map(),
    bounding: { x: 0, y: 0, width: 0, height: 0 },
  }
}

export function resolveCanvasSectionPlacementCandidates({
  items,
  start,
  wrapWidth,
  gap,
  packing = 'flow',
  targetAspect,
}: {
  items: WorkspaceArrangeItem[]
  start: { x: number; y: number }
  wrapWidth: number
  gap: number
  packing?: 'dense' | 'flow'
  targetAspect: number
}): PlacementCandidate[] {
  if (items.length === 0) {
    return [createEmptyPlacementCandidate()]
  }

  const placementItems = items.map(item => ({
    id: item.key,
    width: item.rect.width,
    height: item.rect.height,
  }))
  const candidates = resolveSectionWrapWidthCandidates({
    items,
    wrapWidth,
    gap,
    targetAspect,
  })

  const packed = candidates.map(candidateWrapWidth => {
    const placements =
      packing === 'dense'
        ? resolveDensePacking({
            items: placementItems,
            start,
            wrapWidth: candidateWrapWidth,
            gap,
          })
        : resolveFlowPacking({
            items: placementItems,
            start,
            wrapWidth: candidateWrapWidth,
            gap,
          })

    return createPlacementCandidate(items, placements)
  })
  const frontier = resolveSizeParetoFrontier(
    packed.filter(candidate => candidate.bounding.width > 0 || candidate.bounding.height > 0),
  )

  if (frontier.length === 0) {
    return [createEmptyPlacementCandidate()]
  }

  return dedupePlacementCandidates(frontier)
}

/**
 * The candidates no other candidate beats on both width and height. The canvas scores sections
 * stacked or side by side by a measure that only grows with either side, so a candidate another one
 * is no wider and no taller than can never win and is dropped.
 */
function resolveSizeParetoFrontier(candidates: PlacementCandidate[]): PlacementCandidate[] {
  const sorted = [...candidates].sort((left, right) => {
    if (left.bounding.width !== right.bounding.width) {
      return left.bounding.width - right.bounding.width
    }

    return left.bounding.height - right.bounding.height
  })
  const frontier: PlacementCandidate[] = []
  let minHeight = Number.POSITIVE_INFINITY

  for (const candidate of sorted) {
    if (candidate.bounding.height < minHeight) {
      frontier.push(candidate)
      minHeight = candidate.bounding.height
    }
  }

  return frontier
}

function computePlacedBoundingRect(
  items: WorkspaceArrangeItem[],
  placements: Map<string, { x: number; y: number }>,
) {
  return computeBoundingRect(
    items
      .map(item => {
        const placed = placements.get(item.key)
        if (!placed) {
          return null
        }

        return {
          x: placed.x,
          y: placed.y,
          width: item.rect.width,
          height: item.rect.height,
        }
      })
      .filter((rect): rect is NonNullable<typeof rect> => rect !== null),
  )
}
