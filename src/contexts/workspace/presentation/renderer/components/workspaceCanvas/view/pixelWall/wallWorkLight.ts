import type { Rgb } from '@shared/design/oklch'
import type { WallGrid } from './wallGrid'
import { smoothstep } from './wallNoise'
import { plateStrength, type WallRect } from './wallPlates'

/**
 * The shape says what the window does, besides its colour. Work spreads wide and is alive; a
 * window that waits for you is ringed by a still, dense shore that simply ends; a `glow` (finished
 * work, output, a failure) only rims it.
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
export interface WallWindowRect extends WallRect {
  light?: WallLight
  /** The Space the window stands on (wallPlates.ts): from afar its light starts at that edge. */
  plate?: WallRect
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

/**
 * Reach in CSS px. Up close light lies on the window and shrinks with it, but more slowly
 * (`base` + `scale` at 100%). From 60% down it is the glow around a place, and keeps its size on
 * screen (`afar`) while the place gets smaller. `power` bends the way down to nothing.
 */
const REACH: Record<WallLightShape, { base: number; scale: number; afar: number; power: number }> =
  {
    working: { base: 150, scale: 250, afar: 170, power: 2.1 },
    waiting: { base: 40, scale: 60, afar: 130, power: 1.35 },
    glow: { base: 58, scale: 100, afar: 130, power: 2.4 },
  }
/** Around a plate the light is this strong at least, and full where the window is this near. */
const FAR_SIDE = 0.4
const NEAR_SIDE = 115
/** How much of its light a window keeps back once a card stands for it. */
const CARDS_SPEAK = 0.5
/** Light fainter than this is not drawn. */
const FLOOR = 0.012
/** A light keeps its own colour over a current up to about this many times as strong. */
const OVER_CURRENT = 4
/** What a Space says when several things happen in it. */
const LOUDNESS: Record<WallLightShape, number> = { working: 0, glow: 1, waiting: 2 }

/**
 * The way down from full light to nothing, for each shape. Worked out once, because a power for
 * every cell of every light would cost more than all the rest.
 */
const FALLOFF_STEPS = 256
const FALLOFF = Object.fromEntries(
  Object.entries(REACH).map(([shape, { power }]) => [
    shape,
    Float32Array.from(
      { length: FALLOFF_STEPS + 1 },
      (_, step) => (1 - step / FALLOFF_STEPS) ** power,
    ),
  ]),
) as Record<WallLightShape, Float32Array>

/** Waves leave a working window about every four seconds. */
function wave(distance: number, zoomScale: number, time: number, phase: number): number {
  const onset = Math.min(1, distance / 30)
  const swing = 0.5 + 0.5 * Math.sin(distance / (9 + 9 * zoomScale) - time * 1.5 - phase * 6.28)
  return 1 - 0.42 * onset * onset * (3 - 2 * onset) * swing
}

/** From afar work breathes as a whole, once in about seven seconds. */
function breath(timeSeconds: number | null, phase: number): number {
  return timeSeconds === null
    ? 1
    : 1 - 0.2 * (0.5 + 0.5 * Math.sin(timeSeconds * 0.9 + phase * 6.28))
}

/** The light of all windows, before it is laid on the wall: colour and strength of each cell. */
let lamps = new Float32Array(0)

/**
 * Where two lights meet the stronger one keeps its colour and its strength: cyan and amber mixed
 * evenly would be a green that says nothing, and ten windows at work are not a brighter one.
 */
function pourLight(index: number, color: Rgb, k: number): void {
  const there = lamps[index + 3]!
  if (there === 0) {
    lamps[index] = color[0]
    lamps[index + 1] = color[1]
    lamps[index + 2] = color[2]
    lamps[index + 3] = k
    return
  }
  const squared = (there / k) * (there / k)
  const share = 1 / (1 + squared * squared * squared * squared)
  lamps[index] += (color[0] - lamps[index]!) * share
  lamps[index + 1] += (color[1] - lamps[index + 1]!) * share
  lamps[index + 2] += (color[2] - lamps[index + 2]!) * share
  lamps[index + 3] = Math.max(there, k)
}

/** The loudest light on each plate. From far away it is the only one that the plate shows. */
function loudestOnPlates(windows: readonly WallWindowRect[]): Map<WallRect, number> {
  const loudest = new Map<WallRect, number>()
  for (const { light, plate } of windows) {
    if (light && plate) {
      loudest.set(plate, Math.max(loudest.get(plate) ?? 0, LOUDNESS[light.shape]))
    }
  }
  return loudest
}

/**
 * The cells around a window take the colour of what it is doing. Distances are on screen, so the
 * light stays readable when the windows are small. A window in a Space lights the edge of the
 * Space once that is a solid plate, brightest where the window is near. Many working windows share
 * the water: each one reaches less far, so a busy canvas shows where work happens instead of
 * glowing all over. The cost follows the lit area, not cells × windows.
 */
export function castWorkLight(
  cells: Uint8ClampedArray,
  moved: Float32Array,
  grid: WallGrid,
  windows: readonly WallWindowRect[],
  ground: Rgb,
  strength: number,
  timeSeconds: number | null,
): void {
  if (lamps.length === moved.length * 4) {
    lamps.fill(0)
  } else {
    lamps = new Float32Array(moved.length * 4)
  }
  const zoom = grid.screenCell / grid.worldCell
  const zoomScale = Math.min(1.25, Math.sqrt(zoom))
  const afar = plateStrength(zoom)
  // Seen as cards the windows say themselves what they do; the water only answers them.
  const held = 1 - CARDS_SPEAK * afar
  const quieter = 1 - smoothstep(0.36, 0.2, zoom)
  const loudest = loudestOnPlates(windows)
  const left = grid.originX - grid.firstColumn * grid.screenCell
  const top = grid.originY - grid.firstRow * grid.screenCell
  const working = windows.reduce(
    (count, frame) => count + (frame.light?.shape === 'working' ? 1 : 0),
    0,
  )
  const share = 1 / Math.sqrt(1 + 0.12 * Math.max(0, working - 1))
  let firstLit = moved.length
  let lastLit = -1
  for (const window of windows) {
    const { light } = window
    if (!light || light.intensity <= 0) {
      continue
    }
    const plate = window.plate ?? window
    const isWork = light.shape === 'working'
    const phase = light.phase ?? 0
    const { base, scale, afar: far } = REACH[light.shape]
    const falloff = FALLOFF[light.shape]
    const near = base + scale * zoomScale
    const reach = (near + (far - near) * afar) * (isWork ? share : 1)
    const outvoiced = window.plate && loudest.get(window.plate)! > LOUDNESS[light.shape]
    const level =
      light.intensity *
      strength *
      held *
      (isWork ? 1 + (breath(timeSeconds, phase) - 1) * afar : 1) *
      (outvoiced ? quieter : 1)
    if (level < FLOOR) {
      continue
    }
    const waves = isWork && afar < 1
    // The light's source grows from the window to its plate as the plate becomes solid.
    const frameX = left + window.x * zoom
    const frameY = top + window.y * zoom
    const frameRight = frameX + window.width * zoom
    const frameBottom = frameY + window.height * zoom
    const x = frameX + (plate.x - window.x) * zoom * afar
    const y = frameY + (plate.y - window.y) * zoom * afar
    const right = frameRight + (plate.x + plate.width - window.x - window.width) * zoom * afar
    const bottom = frameBottom + (plate.y + plate.height - window.y - window.height) * zoom * afar
    const spread = window.plate ? (1 - FAR_SIDE) * afar : 0
    const stepsPerPixel = FALLOFF_STEPS / reach
    const firstColumn = Math.max(0, Math.floor((x - reach - grid.originX) / grid.screenCell))
    const lastColumn = Math.min(
      grid.columns - 1,
      Math.floor((right + reach - grid.originX) / grid.screenCell),
    )
    const firstRow = Math.max(0, Math.floor((y - reach - grid.originY) / grid.screenCell))
    const lastRow = Math.min(
      grid.rows - 1,
      Math.floor((bottom + reach - grid.originY) / grid.screenCell),
    )
    for (let row = firstRow; row <= lastRow; row++) {
      const cy = grid.originY + (row + 0.5) * grid.screenCell
      const dy = Math.max(y - cy, 0, cy - bottom)
      for (let column = firstColumn; column <= lastColumn; column++) {
        const cx = grid.originX + (column + 0.5) * grid.screenCell
        const dx = Math.max(x - cx, 0, cx - right)
        const distance = Math.sqrt(dx * dx + dy * dy)
        if (distance >= reach) {
          continue
        }
        let k = level * falloff[Math.floor(distance * stepsPerPixel)]!
        if (waves) {
          k *= 1 + (wave(distance, zoomScale, timeSeconds ?? 0, phase) - 1) * (1 - afar)
        }
        if (spread > 0) {
          const besideX = Math.max(frameX - cx, 0, cx - frameRight)
          const besideY = Math.max(frameY - cy, 0, cy - frameBottom)
          const detour = (Math.sqrt(besideX * besideX + besideY * besideY) - distance) / NEAR_SIDE
          k *= 1 - (spread * detour * detour) / (1 + detour * detour)
        }
        if (k < FLOOR) {
          continue
        }
        const cell = row * grid.columns + column
        pourLight(cell * 4, light.color, k)
        firstLit = Math.min(firstLit, cell)
        lastLit = Math.max(lastLit, cell)
      }
    }
  }
  for (let cell = firstLit; cell <= lastLit; cell++) {
    const index = cell * 4
    const k = lamps[index + 3]!
    if (k === 0) {
      continue
    }
    // Light adds to the current under it, but in its own colour: amber mixed into blue is olive.
    const under = moved[cell]!
    const total = 1 - (1 - under) * (1 - k)
    const drowned = under / (OVER_CURRENT * k)
    const own = 1 / (1 + drowned * drowned)
    const grown = under > 0 ? total / under : 0
    for (let channel = 0; channel < 3; channel++) {
      const base = ground[channel]!
      const current = base + (cells[index + channel]! - base) * grown
      const lamp = base + (lamps[index + channel]! - base) * total
      cells[index + channel] = current + (lamp - current) * own
    }
    moved[cell] = total
  }
}
