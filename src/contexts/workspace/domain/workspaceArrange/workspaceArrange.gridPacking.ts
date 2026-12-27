import { createAppError } from '../../../../shared/errors/appError'
import type { Rect } from './workspaceArrange.flowPacking'

export interface GridItem {
  id: string
  colSpan: number
  rowSpan: number
}

export interface GridPlacement {
  col: number
  row: number
}

export interface GridOccupiedRegion extends GridPlacement {
  colSpan: number
  rowSpan: number
}

export interface DenseGridPackingResult {
  placements: Map<string, GridPlacement>
  columnsUsed: number
  rowsUsed: number
}

interface DenseGridCandidate {
  placements: DenseGridPackingResult
  area: number
  aspectPenalty: number
  width: number
  height: number
}

const COMPACT_AREA_TOLERANCE = 1.25
/** The most grid columns an arrange lays out, on the root canvas and inside a Space alike. */
export const MAX_GRID_COLUMNS = 64
/**
 * The most grid cells one packing may allocate. The grid holds one boolean per cell, so its cost
 * grows with the columns times the rows, not with the item count: a grid that stored state far
 * outside the canvas domain would need is refused, never allocated row by row.
 */
export const MAX_GRID_CELLS = 4_000_000

/**
 * The grid refusal. `cells` is a worst case (every item stacked), so it is stated as a bound. An
 * arrange inside a Space names it (`arrangeWorkspaceInSpace` restates the refusal).
 */
export function arrangeTooLargeError(cells: number, space?: { id: string; name: string }) {
  const counted = Number.isFinite(cells)
  return createAppError('common.invalid_input', {
    debugMessage:
      `${space ? `Space ${JSON.stringify(space.name)}` : 'The canvas'} is too large to arrange: ` +
      (counted
        ? `its grid could need up to ${cells} cells, more than the limit of ${MAX_GRID_CELLS}. `
        : `its grid has no finite size, and the limit is ${MAX_GRID_CELLS} cells. `) +
      'Nothing was changed.',
    details: {
      reason: 'arrange_too_large',
      ...(counted ? { cells } : {}),
      limit: MAX_GRID_CELLS,
      ...(space ? { spaceId: space.id } : {}),
    },
  })
}

function createEmptyGridRow(columnCount: number): boolean[] {
  return Array.from({ length: columnCount }, () => false)
}

function resolveAspectPenalty(aspect: number, targetAspect: number): number {
  if (!Number.isFinite(aspect) || aspect <= 0) {
    return Number.POSITIVE_INFINITY
  }

  if (!Number.isFinite(targetAspect) || targetAspect <= 0) {
    return 0
  }

  return Math.abs(Math.log(aspect / targetAspect))
}

export function resolveDenseGridAutoPlacement({
  items,
  columnCount,
  occupiedRegions = [],
}: {
  items: GridItem[]
  columnCount: number
  occupiedRegions?: GridOccupiedRegion[]
}): DenseGridPackingResult {
  const placements = new Map<string, GridPlacement>()
  if (items.length === 0) {
    return { placements, columnsUsed: 0, rowsUsed: 0 }
  }

  const safeColumnCount = Number.isFinite(columnCount) ? Math.max(1, Math.floor(columnCount)) : 1
  const grid: boolean[][] = []

  const ensureRow = (rowIndex: number): boolean[] => {
    while (grid.length <= rowIndex) {
      grid.push(createEmptyGridRow(safeColumnCount))
    }
    return grid[rowIndex]!
  }

  const isRegionFree = ({
    col,
    row,
    colSpan,
    rowSpan,
  }: {
    col: number
    row: number
    colSpan: number
    rowSpan: number
  }): boolean => {
    for (let r = row; r < row + rowSpan; r += 1) {
      const rowCells = ensureRow(r)
      for (let c = col; c < col + colSpan; c += 1) {
        if (rowCells[c]) {
          return false
        }
      }
    }
    return true
  }

  const occupyRegion = ({
    col,
    row,
    colSpan,
    rowSpan,
  }: {
    col: number
    row: number
    colSpan: number
    rowSpan: number
  }) => {
    for (let r = row; r < row + rowSpan; r += 1) {
      const rowCells = ensureRow(r)
      for (let c = col; c < col + colSpan; c += 1) {
        rowCells[c] = true
      }
    }
  }

  // What the grid really allocates: `safeColumnCount` cells per row, and no row lies below the
  // occupied regions plus every item stacked (dense placement always fits an item there).
  const rowBound =
    occupiedRegions.reduce(
      (max, region) => Math.max(max, Math.max(0, region.row) + Math.max(1, region.rowSpan)),
      0,
    ) + items.reduce((sum, item) => sum + Math.max(1, item.rowSpan), 0)
  const allocatedCells = safeColumnCount * rowBound
  if (!(allocatedCells <= MAX_GRID_CELLS)) {
    throw arrangeTooLargeError(allocatedCells)
  }

  let columnsUsed = 0
  let rowsUsed = 0

  for (const region of occupiedRegions) {
    const colSpan = Math.max(1, Math.floor(region.colSpan))
    const rowSpan = Math.max(1, Math.floor(region.rowSpan))
    const col = Math.max(0, Math.floor(region.col))
    const row = Math.max(0, Math.floor(region.row))

    if (col + colSpan > safeColumnCount) {
      throw new Error(`Occupied region exceeds columnCount (${col + colSpan} > ${safeColumnCount})`)
    }

    occupyRegion({ col, row, colSpan, rowSpan })
    columnsUsed = Math.max(columnsUsed, col + colSpan)
    rowsUsed = Math.max(rowsUsed, row + rowSpan)
  }

  for (const item of items) {
    const colSpan = Math.max(1, Math.floor(item.colSpan))
    const rowSpan = Math.max(1, Math.floor(item.rowSpan))
    if (colSpan > safeColumnCount) {
      throw new Error(
        `Grid item "${item.id}" is wider than columnCount (${colSpan} > ${safeColumnCount})`,
      )
    }

    let placed: GridPlacement | null = null

    for (let row = 0; placed === null; row += 1) {
      for (let col = 0; col <= safeColumnCount - colSpan; col += 1) {
        if (!isRegionFree({ col, row, colSpan, rowSpan })) {
          continue
        }

        occupyRegion({ col, row, colSpan, rowSpan })
        placed = { col, row }
        placements.set(item.id, placed)
        columnsUsed = Math.max(columnsUsed, col + colSpan)
        rowsUsed = Math.max(rowsUsed, row + rowSpan)
        break
      }
    }
  }

  return { placements, columnsUsed, rowsUsed }
}

/** Row counts a column-first placement tries: the tallest item up to every item in one column. */
function resolveColumnFirstRowCandidates({
  items,
  floorRows,
}: {
  items: GridItem[]
  floorRows: number
}): number[] {
  const minRows = Math.max(1, ...items.map(item => Math.max(1, Math.floor(item.rowSpan))))
  const totalRows = items.reduce((sum, item) => sum + Math.max(1, Math.floor(item.rowSpan)), 0)
  const rows = new Set<number>()
  for (let rowCount = minRows; rowCount <= Math.min(totalRows, minRows + 8); rowCount += 1) {
    rows.add(rowCount)
  }
  if (floorRows >= minRows && floorRows <= totalRows) {
    rows.add(floorRows)
  }

  return [...rows].sort((left, right) => left - right)
}

/**
 * Dense placement that fills each column top to bottom before the next one: the row-first
 * placement run on the transposed grid, transposed back.
 */
function resolveColumnFirstDenseGridPlacement({
  items,
  rowCount,
}: {
  items: GridItem[]
  rowCount: number
}): DenseGridPackingResult {
  const transposed = resolveDenseGridAutoPlacement({
    items: items.map(item => ({ id: item.id, colSpan: item.rowSpan, rowSpan: item.colSpan })),
    columnCount: rowCount,
  })
  const placements = new Map<string, GridPlacement>()
  for (const [id, placement] of transposed.placements.entries()) {
    placements.set(id, { col: placement.row, row: placement.col })
  }

  return { placements, columnsUsed: transposed.rowsUsed, rowsUsed: transposed.columnsUsed }
}

export function resolveBestDenseGridPacking({
  items,
  start,
  cell,
  gap = 0,
  targetAspect,
  maxColumns,
  maxHeight,
  compactAreaTolerance = COMPACT_AREA_TOLERANCE,
  occupiedRegions = [],
  minBounds,
}: {
  items: GridItem[]
  start: { x: number; y: number }
  cell: { width: number; height: number }
  gap?: number
  targetAspect: number
  maxColumns?: number
  maxHeight?: number
  compactAreaTolerance?: number
  occupiedRegions?: GridOccupiedRegion[]
  /**
   * The size the packing's container never shrinks below (a Space's content area at its minimum
   * size). Candidates are then scored by the container they leave, so one that fills the floor
   * beats a narrower one the floor would pad with empty space; column-first placements are tried
   * as well, since they fill a floor that is wider than one column of items.
   */
  minBounds?: { width: number; height: number }
}): { placements: Map<string, { x: number; y: number }>; bounding: Rect } | null {
  if (items.length === 0) {
    return { placements: new Map(), bounding: { x: start.x, y: start.y, width: 0, height: 0 } }
  }

  const safeCellWidth = Number.isFinite(cell.width) && cell.width > 0 ? Math.floor(cell.width) : 1
  const safeCellHeight =
    Number.isFinite(cell.height) && cell.height > 0 ? Math.floor(cell.height) : 1
  const safeGap = Number.isFinite(gap) ? Math.max(0, Math.floor(gap)) : 0
  const safeAspect = Number.isFinite(targetAspect) && targetAspect > 0 ? targetAspect : 16 / 9
  const safeCompactAreaTolerance =
    Number.isFinite(compactAreaTolerance) && compactAreaTolerance >= 1
      ? compactAreaTolerance
      : COMPACT_AREA_TOLERANCE

  const safeOccupiedRegions = Array.isArray(occupiedRegions) ? occupiedRegions : []
  const safeMinBounds =
    minBounds &&
    Number.isFinite(minBounds.width) &&
    Number.isFinite(minBounds.height) &&
    minBounds.width > 0 &&
    minBounds.height > 0
      ? minBounds
      : null
  const minColumnsFromOccupied =
    safeOccupiedRegions.length > 0
      ? Math.max(
          1,
          ...safeOccupiedRegions.map(region => {
            const col = Number.isFinite(region.col) ? Math.max(0, Math.floor(region.col)) : 0
            const colSpan = Number.isFinite(region.colSpan)
              ? Math.max(1, Math.floor(region.colSpan))
              : 1
            return col + colSpan
          }),
        )
      : 1
  const minColumns = Math.max(
    1,
    minColumnsFromOccupied,
    ...items.map(item => Math.max(1, Math.floor(item.colSpan))),
  )
  const areaCells = items.reduce(
    (sum, item) =>
      sum + Math.max(1, Math.floor(item.colSpan)) * Math.max(1, Math.floor(item.rowSpan)),
    0,
  )
  const occupiedAreaCells = safeOccupiedRegions.reduce((sum, region) => {
    const colSpan = Number.isFinite(region.colSpan) ? Math.max(1, Math.floor(region.colSpan)) : 1
    const rowSpan = Number.isFinite(region.rowSpan) ? Math.max(1, Math.floor(region.rowSpan)) : 1
    return sum + colSpan * rowSpan
  }, 0)
  const totalAreaCells = areaCells + occupiedAreaCells
  const totalColSpan =
    items.reduce((sum, item) => sum + Math.max(1, Math.floor(item.colSpan)), 0) +
    safeOccupiedRegions.reduce((sum, region) => {
      const colSpan = Number.isFinite(region.colSpan) ? Math.max(1, Math.floor(region.colSpan)) : 1
      return sum + colSpan
    }, 0)

  const maxColumnsLimit = (() => {
    if (typeof maxColumns === 'number' && Number.isFinite(maxColumns)) {
      return Math.max(minColumns, Math.floor(maxColumns))
    }

    return Math.max(minColumns, Math.min(64, totalColSpan))
  })()

  if (maxColumnsLimit < minColumns) {
    return null
  }

  const idealColumns = (() => {
    if (totalAreaCells <= 0) {
      return minColumns
    }

    const strideWidth = safeCellWidth + safeGap
    const strideHeight = safeCellHeight + safeGap
    const estimated = Math.sqrt(totalAreaCells * safeAspect * (strideHeight / strideWidth))
    return Math.max(minColumns, Math.min(maxColumnsLimit, Math.round(estimated)))
  })()

  const columnCandidates = new Set<number>()
  const addCandidate = (value: number) => {
    if (!Number.isFinite(value)) {
      return
    }

    const snapped = Math.max(minColumns, Math.min(maxColumnsLimit, Math.round(value)))
    columnCandidates.add(snapped)
  }

  addCandidate(minColumns)
  addCandidate(maxColumnsLimit)
  addCandidate(Math.floor(maxColumnsLimit / 2))

  for (let delta = -3; delta <= 3; delta += 1) {
    addCandidate(idealColumns + delta)
  }

  const sqrtArea = Math.sqrt(Math.max(1, totalAreaCells))
  addCandidate(Math.round(sqrtArea))
  addCandidate(Math.round(sqrtArea * 1.25))
  addCandidate(Math.round(sqrtArea * 1.5))
  addCandidate(Math.round(sqrtArea * 2))

  const sortedCandidates = [...columnCandidates].sort((a, b) => a - b)

  const candidates: DenseGridCandidate[] = []
  const pushCandidate = (gridPlacement: DenseGridPackingResult) => {
    const width =
      gridPlacement.columnsUsed > 0
        ? gridPlacement.columnsUsed * safeCellWidth + (gridPlacement.columnsUsed - 1) * safeGap
        : 0
    const height =
      gridPlacement.rowsUsed > 0
        ? gridPlacement.rowsUsed * safeCellHeight + (gridPlacement.rowsUsed - 1) * safeGap
        : 0

    if (typeof maxHeight === 'number' && Number.isFinite(maxHeight) && maxHeight >= 0) {
      if (height > maxHeight) {
        return
      }
    }
    if (gridPlacement.columnsUsed > maxColumnsLimit) {
      return
    }

    const containerWidth = Math.max(width, safeMinBounds?.width ?? 0)
    const containerHeight = Math.max(height, safeMinBounds?.height ?? 0)
    candidates.push({
      placements: gridPlacement,
      area: containerWidth * containerHeight,
      aspectPenalty: resolveAspectPenalty(
        containerHeight > 0 ? containerWidth / containerHeight : Number.POSITIVE_INFINITY,
        safeAspect,
      ),
      width,
      height,
    })
  }

  for (const columnCount of sortedCandidates) {
    if (columnCount < minColumns) {
      continue
    }

    pushCandidate(
      resolveDenseGridAutoPlacement({
        items,
        columnCount,
        occupiedRegions: safeOccupiedRegions,
      }),
    )
  }

  if (safeMinBounds && safeOccupiedRegions.length === 0) {
    for (const rowCount of resolveColumnFirstRowCandidates({
      items,
      floorRows: Math.floor((safeMinBounds.height + safeGap) / (safeCellHeight + safeGap)),
    })) {
      pushCandidate(resolveColumnFirstDenseGridPlacement({ items, rowCount }))
    }
  }

  const minArea = Math.min(...candidates.map(candidate => candidate.area))
  const compactCandidates = candidates.filter(
    candidate => candidate.area <= minArea * safeCompactAreaTolerance,
  )
  const rankedCandidates = compactCandidates.length > 0 ? compactCandidates : candidates
  const best =
    rankedCandidates.sort((left, right) => {
      if (left.aspectPenalty !== right.aspectPenalty) {
        return left.aspectPenalty - right.aspectPenalty
      }

      if (left.height !== right.height) {
        return left.height - right.height
      }

      if (left.area !== right.area) {
        return left.area - right.area
      }

      return left.width - right.width
    })[0] ?? null

  if (!best) {
    return null
  }

  const pixelPlacements = new Map<string, { x: number; y: number }>()
  for (const item of items) {
    const placed = best.placements.placements.get(item.id)
    if (!placed) {
      continue
    }

    pixelPlacements.set(item.id, {
      x: start.x + placed.col * (safeCellWidth + safeGap),
      y: start.y + placed.row * (safeCellHeight + safeGap),
    })
  }

  return {
    placements: pixelPlacements,
    bounding: {
      x: start.x,
      y: start.y,
      width: best.width,
      height: best.height,
    },
  }
}
