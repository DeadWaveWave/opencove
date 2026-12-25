import { createWall2d } from './wall2d'
import { fillWallCells } from './wallCells'
import { projectWallGlass, readWallGlassRadius } from './wallGlass'
import { packWallChrome } from './wallChrome'
import { resolveWallGrid } from './wallGrid'
import { resolveWallLattice } from './wallLattice'
import { readWallPalette } from './wallPalette'
import type { WallWindowRect } from './wallWorkLight'

/** The preview has no shell around it. */
const NO_CHROME = packWallChrome([])

/**
 * The canvas background in the Settings preview: its dots and currents, drawn with Canvas 2D at
 * zoom 1 behind the preview windows. It owns copied geometry only.
 */
export function createPixelWallPreview(canvas: HTMLCanvasElement, scope: HTMLElement) {
  const surface = createWall2d(canvas)
  let palette = readWallPalette(scope)
  let radius = readWallGlassRadius(scope)
  let cells: Uint8ClampedArray | undefined
  let width = 0
  let height = 0
  let windows: WallWindowRect[] = []

  return {
    measure(): void {
      const bounds = scope.getBoundingClientRect()
      width = bounds.width
      height = bounds.height
      windows = [...scope.querySelectorAll<HTMLElement>('[data-cove-part="window"]')].map(node => {
        const rect = node.getBoundingClientRect()
        return {
          x: rect.left - bounds.left,
          y: rect.top - bounds.top,
          width: rect.width,
          height: rect.height,
        }
      })
    },
    refreshTheme(): void {
      palette = readWallPalette(scope)
      radius = readWallGlassRadius(scope)
    },
    /** A clock in ms moves the currents; null draws the still wall. */
    draw(now: number | null): void {
      const view = { x: 0, y: 0, zoom: 1, width, height }
      const grid = resolveWallGrid(view)
      cells = fillWallCells(grid, palette, now === null ? null : now / 1000, {
        out: cells,
        windows,
      })
      surface.draw({
        grid,
        cells,
        lattice: resolveWallLattice(view),
        ground: palette.cell,
        dot: palette.dot,
        glass: projectWallGlass(windows, view, radius),
        chrome: NO_CHROME,
        width,
        height,
        dpr: Math.min(2, window.devicePixelRatio || 1),
      })
    },
    clear(): void {
      surface.clear()
    },
    dispose(): void {
      surface.dispose()
    },
  }
}
