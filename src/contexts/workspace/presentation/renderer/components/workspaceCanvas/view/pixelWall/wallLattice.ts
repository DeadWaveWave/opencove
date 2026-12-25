import type { WallViewport } from './wallGrid'

/** A dot's side on screen, in CSS px, at every zoom. */
export const WALL_DOT = 2
/** World distance between lattice points at 100%: sixteen of them are one 24px canvas grid step. */
const WORLD_PITCH = 1.5
/** The threshold pattern repeats after this many points in both directions. */
export const WALL_PATTERN = 64
/** At rest every sixteenth point is lit, and the ones halfway fade in as the lattice spreads. */
export const WALL_REST_STEP = 16
/** Screen distance between points stays in (√½, √2] dots; past that the lattice divides. */
const MAX_PITCH = WALL_DOT * Math.SQRT2

/**
 * The dots the canvas background is drawn with. They stand still in the world, and light is only
 * ever a question of how many of them are lit: each point has a threshold from an ordered dither
 * pattern, and shows while the light there exceeds it. The pattern is self-similar (the points of
 * a coarse lattice are the even points of the next finer one, in the same order), so zooming in
 * grows new dots between the old ones instead of scaling them.
 */
export interface WallLattice {
  /** Screen distance between points, in CSS px. */
  pitch: number
  /** Screen position of a point whose pattern index is 0, just before the wall's corner. */
  originX: number
  originY: number
  /** Lit share of points per unit of covered area: keeps brightness equal across zooms. */
  density: number
  /** 0 to 1: how far the resting dots halfway between the others have faded in. */
  halfway: number
}

/** `x` moved by whole periods into (-period, 0]. */
function before(x: number, period: number): number {
  return (((x % period) + period) % period) - period
}

export function resolveWallLattice({ x, y, zoom }: WallViewport): WallLattice {
  let pitch = WORLD_PITCH * (zoom > 0 && Number.isFinite(zoom) ? zoom : 1)
  while (pitch > MAX_PITCH) {
    pitch /= 2
  }
  while (pitch <= MAX_PITCH / 2) {
    pitch *= 2
  }
  const period = WALL_PATTERN * pitch
  const spread = Math.log2(pitch / (MAX_PITCH / 2))
  const t = Math.min(1, Math.max(0, (spread - 0.3) / 0.7))
  return {
    pitch,
    originX: before(x, period),
    originY: before(y, period),
    density: (pitch * pitch) / (WALL_DOT * WALL_DOT),
    halfway: t * t * (3 - 2 * t),
  }
}

/** The threshold in [0, 1) of the point at (column, row) of the pattern, as in the shader. */
export function wallThreshold(column: number, row: number): number {
  let threshold = 0
  let weight = 0.25
  for (let level = 1; level < WALL_PATTERN; level *= 2) {
    const x = column & level ? 1 : 0
    const y = row & level ? 1 : 0
    threshold += weight * (((x ^ y) << 1) | y)
    weight /= 4
  }
  return threshold
}
