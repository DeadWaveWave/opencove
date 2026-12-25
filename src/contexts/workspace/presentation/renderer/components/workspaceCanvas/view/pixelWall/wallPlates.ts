import type { WallWindowRect } from './wallWorkLight'

export interface WallRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * How much of a solid plate a Space is at this zoom: 0 up close, 1 from 60% and further out. The
 * same ramp as `--cove-space-plate` in workspace-space-regions.css; keep the two alike.
 */
export function plateStrength(zoom: number): number {
  return Math.min(1, Math.max(0, (0.92 - zoom) / 0.32))
}

function holds(plate: WallRect, x: number, y: number): boolean {
  return x >= plate.x && x <= plate.x + plate.width && y >= plate.y && y <= plate.y + plate.height
}

/**
 * Tells each lit window which plate it stands on, since the plate hides the wall around it: the
 * outermost Space under its centre. Windows on the bare canvas and dark ones stay as they are.
 */
export function placeLightsOnPlates(
  windows: readonly WallWindowRect[],
  plates: readonly WallRect[],
): WallWindowRect[] {
  return windows.map(window => {
    if (!window.light) {
      return window
    }
    const x = window.x + window.width / 2
    const y = window.y + window.height / 2
    let plate: WallRect | null = null
    for (const candidate of plates) {
      const larger =
        plate === null || candidate.width * candidate.height > plate.width * plate.height
      if (larger && holds(candidate, x, y)) {
        plate = candidate
      }
    }
    return plate ? { ...window, plate } : window
  })
}
