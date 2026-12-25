import { PIXEL_WALL } from '@shared/design/themeGenerator'
import type { WallGrid } from './wallGrid'
import type { WallPalette } from './wallPalette'
import { mixWallCell } from './wallWorkLight'

/** Reach and softness in CSS px, independent of zoom. */
const REACH = 400
const SOFTNESS = 52_000

/** The pointer carries a wide, faint light: the water shows where you are before you click. */
export function castCursorSpotlight(
  cells: Uint8ClampedArray,
  moved: Float32Array,
  grid: WallGrid,
  palette: WallPalette,
  spot: { x: number; y: number },
): void {
  const { spotA } = PIXEL_WALL[palette.appearance]
  const cellAt = (position: number, origin: number) =>
    Math.floor((position - origin) / grid.screenCell)
  const firstColumn = Math.max(0, cellAt(spot.x - REACH, grid.originX))
  const lastColumn = Math.min(grid.columns - 1, cellAt(spot.x + REACH, grid.originX))
  const firstRow = Math.max(0, cellAt(spot.y - REACH, grid.originY))
  const lastRow = Math.min(grid.rows - 1, cellAt(spot.y + REACH, grid.originY))
  for (let row = firstRow; row <= lastRow; row++) {
    const dy = grid.originY + (row + 0.5) * grid.screenCell - spot.y
    for (let column = firstColumn; column <= lastColumn; column++) {
      const dx = grid.originX + (column + 0.5) * grid.screenCell - spot.x
      const distance = dx * dx + dy * dy
      if (distance >= REACH * REACH) {
        continue
      }
      const cell = row * grid.columns + column
      const k = spotA * Math.exp(-distance / SOFTNESS)
      moved[cell] = mixWallCell(cells, cell * 4, palette.spot, k, moved[cell]!)
    }
  }
}
