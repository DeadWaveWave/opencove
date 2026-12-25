import type { Rgb } from '@shared/design/oklch'
import type { WallGrid } from './wallGrid'
import {
  WALL_DOT,
  WALL_PATTERN,
  WALL_REST_STEP,
  wallThreshold,
  type WallLattice,
} from './wallLattice'
import { smoothstep } from './wallNoise'
import { WALL_TONE } from './wallTone'

const MASK = WALL_PATTERN - 1
const HALF_STEP = WALL_REST_STEP / 2
const THRESHOLDS = Float32Array.from({ length: WALL_PATTERN * WALL_PATTERN }, (_, index) =>
  wallThreshold(index & MASK, Math.floor(index / WALL_PATTERN)),
)
/** A lit share below this lights no dot that is not already lit at rest. */
const DARK = 0.0006

/** A lattice axis: each point's first pixel, the cells on both sides and the share of the next. */
function measureAxis(
  origin: number,
  pitch: number,
  size: number,
  cellOrigin: number,
  cellSize: number,
  cells: number,
) {
  const count = Math.max(0, Math.ceil((size - origin) / pitch) + 1)
  const pixel = new Int32Array(count)
  const cell = new Int32Array(count)
  const next = new Int32Array(count)
  const blend = new Float32Array(count)
  for (let index = 0; index < count; index++) {
    const at = origin + index * pitch
    const position = (at - cellOrigin) / cellSize - 0.5
    const before = Math.floor(position)
    pixel[index] = Math.floor(at - WALL_DOT / 2 + 0.5)
    cell[index] = Math.min(cells - 1, Math.max(0, before))
    next[index] = Math.min(cells - 1, Math.max(0, before + 1))
    blend[index] = smoothstep(0, 1, position - before)
  }
  return { count, pixel, cell, next, blend }
}

/** What the shader works out at every point, here once per cell: lit share, then dot colour. */
function measureCells(
  cells: Uint8ClampedArray,
  count: number,
  density: number,
  ground: Rgb,
  dot: Rgb,
): Float32Array {
  const tones = new Float32Array(count * 4)
  for (let index = 0; index < tones.length; index += 4) {
    const light = cells[index + 3]! / 255
    if (light <= 0.004) {
      tones[index + 1] = dot[0]
      tones[index + 2] = dot[1]
      tones[index + 3] = dot[2]
      continue
    }
    tones[index] = WALL_TONE.coverage * light ** WALL_TONE.gamma * density
    const bright = WALL_TONE.dim + (1 - WALL_TONE.dim) * smoothstep(0.05, 0.7, light)
    const tint = smoothstep(0, 0.25, light)
    for (let channel = 0; channel < 3; channel++) {
      const base = ground[channel]!
      // Cells hold whole numbers, so a full colour can come out just above 255, which would spill
      // into the next channel of the packed pixel.
      const hue = Math.min(255, Math.max(0, (cells[index + channel]! - base * (1 - light)) / light))
      const rest = dot[channel]!
      tones[index + 1 + channel] = rest + (base + (hue - base) * bright - rest) * tint
    }
  }
  return tones
}

/**
 * Paints the lattice's dots at one pixel per CSS pixel, as the shader does. `out` holds one
 * RGBA pixel per element for `width` × `height` and is cleared first: the water between the dots
 * stays transparent.
 */
export function paintWallDots(
  out: Uint32Array,
  width: number,
  height: number,
  {
    grid,
    cells,
    lattice,
    ground,
    dot,
  }: {
    grid: WallGrid
    cells: Uint8ClampedArray
    lattice: WallLattice
    ground: Rgb
    dot: Rgb
  },
): void {
  out.fill(0)
  if (grid.columns === 0 || grid.rows === 0) {
    return
  }
  const { pitch, density, halfway, originX, originY } = lattice
  const columns = measureAxis(originX, pitch, width, grid.originX, grid.screenCell, grid.columns)
  const rows = measureAxis(originY, pitch, height, grid.originY, grid.screenCell, grid.rows)
  const tones = measureCells(cells, grid.columns * grid.rows, density, ground, dot)
  /** The cells of one row of points, already blended downwards. */
  const line = new Float32Array(grid.columns * 4)
  /** The columns of the pattern that this row can light, and the light each comes and is full at. */
  const reach = new Uint8Array(WALL_PATTERN)
  const from = new Float64Array(WALL_PATTERN)
  const full = new Float64Array(WALL_PATTERN)
  const put = (x: number, y: number, on: number, at: number, next: number, across: number) => {
    const red = line[at + 1]! + (line[next + 1]! - line[at + 1]!) * across
    const green = line[at + 2]! + (line[next + 2]! - line[at + 2]!) * across
    const blue = line[at + 3]! + (line[next + 3]! - line[at + 3]!) * across
    // Little endian, as ImageData is on every platform Chromium runs on.
    const pixel = (((on * 255) << 24) | (blue << 16) | (green << 8) | red) >>> 0
    const right = Math.min(width, x + WALL_DOT)
    const bottom = Math.min(height, y + WALL_DOT)
    for (let row = Math.max(0, y); row < bottom; row++) {
      for (let index = row * width + Math.max(0, x); index < row * width + right; index++) {
        if (out[index]! >>> 24 <= pixel >>> 24) {
          out[index] = pixel
        }
      }
    }
  }
  for (let row = 0; row < rows.count; row++) {
    const top = rows.cell[row]! * grid.columns * 4
    const bottom = rows.next[row]! * grid.columns * 4
    const down = rows.blend[row]!
    for (let index = 0; index < line.length; index++) {
      line[index] = tones[top + index]! + (tones[bottom + index]! - tones[top + index]!) * down
    }
    let peak = 0
    for (let index = 0; index < line.length; index += 4) {
      peak = Math.max(peak, line[index]!)
    }
    const pattern = (row & MASK) * WALL_PATTERN
    const y = rows.pixel[row]!
    const resting = row % WALL_REST_STEP === 0 ? 1 : row % HALF_STEP === 0 ? halfway : 0
    // Most thresholds are above even the brightest light of a row: those points are not looked at.
    let reachable = 0
    for (let column = 0; column < WALL_PATTERN; column++) {
      const threshold = THRESHOLDS[pattern + column]!
      const soft = WALL_TONE.soft * threshold + 0.0003 * density
      if (peak > threshold - soft || (resting > 0 && column % HALF_STEP === 0)) {
        reach[reachable] = column
        from[reachable] = threshold - soft
        full[reachable] = threshold + soft
        reachable += 1
      }
    }
    for (let start = 0; start < columns.count; start += WALL_PATTERN) {
      for (let index = 0; index < reachable; index++) {
        const column = start + reach[index]!
        if (column >= columns.count) {
          break
        }
        const at = columns.cell[column]! * 4
        const next = columns.next[column]! * 4
        const across = columns.blend[column]!
        const level = line[at]! + (line[next]! - line[at]!) * across
        let on = 0
        if (level > DARK && level > from[index]!) {
          on = level >= full[index]! ? 1 : smoothstep(from[index]!, full[index]!, level)
        }
        if (resting > 0 && column % HALF_STEP === 0) {
          on = Math.max(on, column % WALL_REST_STEP === 0 ? resting : halfway)
        }
        if (on > 0) {
          put(columns.pixel[column]!, y, on, at, next, across)
        }
      }
    }
  }
}
