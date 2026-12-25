import type { Rgb } from '@shared/design/oklch'
import type { WallGrid } from './wallGrid'

/**
 * The shape says what the window does, besides its colour. Work spreads wide and travels
 * outwards; a window that waits for you is ringed by a still, dense shore that simply ends; a
 * `glow` (finished work, output) only rims it.
 */
export type WallLightShape = 'working' | 'waiting' | 'glow'

export interface WallLight {
  color: Rgb
  /** 0 to 1. */
  intensity: number
  shape: WallLightShape
  /** 0 to 1, so windows do not beat in step. */
  phase?: number
}

/** A window's frame in world coordinates, and the light it casts on the wall. */
export interface WallWindowRect {
  x: number
  y: number
  width: number
  height: number
  light?: WallLight
}

/** Mixes `cells[index]` toward `color` by `k`; returns the combined distance moved. */
export function mixWallCell(
  cells: Uint8ClampedArray,
  index: number,
  color: Rgb,
  k: number,
  moved: number,
): number {
  cells[index] += (color[0] - cells[index]!) * k
  cells[index + 1] += (color[1] - cells[index + 1]!) * k
  cells[index + 2] += (color[2] - cells[index + 2]!) * k
  return 1 - (1 - moved) * (1 - k)
}

/** Reach in CSS px at 25% and 100%: light shrinks with the windows, but more slowly. */
const REACH: Record<WallLightShape, { base: number; scale: number }> = {
  working: { base: 56, scale: 96 },
  waiting: { base: 40, scale: 60 },
  glow: { base: 22, scale: 38 },
}
/** Light fainter than this is not drawn. */
const FLOOR = 0.012

function falloff(shape: WallLightShape, distance: number, reach: number): number {
  if (shape === 'waiting') {
    return distance >= reach ? 0 : (1 - distance / reach) ** 1.35
  }
  return Math.exp((-1.2 * distance) / reach)
}

/** Waves leave a working window about every four seconds. */
function wave(distance: number, zoomScale: number, time: number, phase: number): number {
  const onset = Math.min(1, distance / 30)
  const swing = 0.5 + 0.5 * Math.sin(distance / (9 + 9 * zoomScale) - time * 1.5 - phase * 6.28)
  return 1 - 0.42 * onset * onset * (3 - 2 * onset) * swing
}

/**
 * The cells around a window take the colour of what it is doing. Distances are on screen, so the
 * light stays readable when the windows are small. Many working windows share the water: each one
 * reaches less far, so a busy canvas shows where work happens instead of glowing all over. The
 * cost follows the lit area, not cells × windows.
 */
export function castWorkLight(
  cells: Uint8ClampedArray,
  moved: Float32Array,
  grid: WallGrid,
  windows: readonly WallWindowRect[],
  strength: number,
  timeSeconds: number | null,
): void {
  const zoom = grid.screenCell / grid.worldCell
  const zoomScale = Math.min(1.25, Math.sqrt(zoom))
  const left = grid.originX - grid.firstColumn * grid.screenCell
  const top = grid.originY - grid.firstRow * grid.screenCell
  const working = windows.reduce(
    (count, frame) => count + (frame.light?.shape === 'working' ? 1 : 0),
    0,
  )
  const share = 1 / Math.sqrt(1 + 0.12 * Math.max(0, working - 1))
  for (const { light, ...frame } of windows) {
    if (!light || light.intensity <= 0) {
      continue
    }
    const { base, scale } = REACH[light.shape]
    const reach = (base + scale * zoomScale) * (light.shape === 'working' ? share : 1)
    const level = light.intensity * strength
    const extent =
      light.shape === 'waiting' ? reach : (Math.log(Math.max(1, level / FLOOR)) * reach) / 1.2
    const x = left + frame.x * zoom
    const y = top + frame.y * zoom
    const right = x + frame.width * zoom
    const bottom = y + frame.height * zoom
    const firstColumn = Math.max(0, Math.floor((x - extent - grid.originX) / grid.screenCell))
    const lastColumn = Math.min(
      grid.columns - 1,
      Math.floor((right + extent - grid.originX) / grid.screenCell),
    )
    const firstRow = Math.max(0, Math.floor((y - extent - grid.originY) / grid.screenCell))
    const lastRow = Math.min(
      grid.rows - 1,
      Math.floor((bottom + extent - grid.originY) / grid.screenCell),
    )
    for (let row = firstRow; row <= lastRow; row++) {
      const cy = grid.originY + (row + 0.5) * grid.screenCell
      const dy = Math.max(y - cy, 0, cy - bottom)
      for (let column = firstColumn; column <= lastColumn; column++) {
        const cx = grid.originX + (column + 0.5) * grid.screenCell
        const dx = Math.max(x - cx, 0, cx - right)
        const distance = Math.sqrt(dx * dx + dy * dy)
        let k = level * falloff(light.shape, distance, reach)
        if (light.shape === 'working') {
          k *= wave(distance, zoomScale, timeSeconds ?? 0, light.phase ?? 0)
        }
        if (k < FLOOR) {
          continue
        }
        const cell = row * grid.columns + column
        moved[cell] = mixWallCell(cells, cell * 4, light.color, k, moved[cell]!)
      }
    }
  }
}
