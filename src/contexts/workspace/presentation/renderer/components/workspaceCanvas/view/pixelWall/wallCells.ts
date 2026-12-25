import { castCursorSpotlight } from './wallSpotlight'
import type { Rgb } from '@shared/design/oklch'
import { PIXEL_WALL } from '@shared/design/themeGenerator'
import type { WallScreenRect } from './wallChrome'
import type { WallGrid } from './wallGrid'
import type { WallPalette } from './wallPalette'
import { forEachRingCell, type Ripple } from './ripples'
import { castWorkLight, mixWallCell, type WallWindowRect } from './wallWorkLight'
import { fbm, smoothstep } from './wallNoise'

/** Optional inputs of a wall frame. */
export interface WallCellOptions {
  /** A buffer to reuse while the grid size is unchanged. */
  out?: Uint8ClampedArray
  windows?: readonly WallWindowRect[]
  ripples?: readonly Ripple[]
  /** Screen bands under the shell's top bar and sidebar, which are not part of the canvas. */
  chrome?: readonly WallScreenRect[]
  /** How far the currents under the canvas have moved with the camera, in CSS px. */
  current?: { x: number; y: number }
  /** How much faster than usual the currents drift (showcase mode). */
  currentSpeed?: number
  /** Latest pointer in CSS pixels; only used with an ambient clock. */
  spot?: { x: number; y: number } | null
}

const WHITE: Rgb = [255, 255, 255]
/** Windows covering this share of the canvas leave the currents at their quietest. */
const FULL_COVERAGE = 0.5
const QUIET_CURRENT = 0.16
/** From far away the lights are the picture: the currents then keep this share of their light. */
const FAR_CURRENT = 0.55

/** Share of the canvas (the wall without the shell's chrome) its windows cover, 0 to 1. */
function windowCoverage(
  grid: WallGrid,
  windows: readonly WallWindowRect[],
  chrome: readonly WallScreenRect[],
): number {
  const zoom = grid.screenCell / grid.worldCell
  const left = grid.originX - grid.firstColumn * grid.screenCell
  const top = grid.originY - grid.firstRow * grid.screenCell
  let covered = 0
  for (const frame of windows) {
    const x = left + frame.x * zoom
    const y = top + frame.y * zoom
    covered +=
      Math.max(0, Math.min(grid.width, x + frame.width * zoom) - Math.max(0, x)) *
      Math.max(0, Math.min(grid.height, y + frame.height * zoom) - Math.max(0, y))
  }
  const canvas = chrome.reduce(
    (area, band) => area - band.width * band.height,
    grid.width * grid.height,
  )
  return canvas > 0 ? Math.min(1, covered / canvas) : 1
}

/**
 * The currents: a few wide ribbons of light that drift under the canvas and bend slowly. They
 * keep one size on screen at every zoom, as deep water does under a map.
 */
function currentAt(x: number, y: number, time: number): number {
  const bend = fbm(x / 980 + time * 0.012, y / 620 - time * 0.008)
  const curl = fbm(x / 420 - time * 0.01 + 9, y / 300 + 4)
  const phase = y / 520 + x / 2600 + bend * 2.6 + curl * 0.55
  const ridge = (0.5 - 0.5 * Math.cos(2 * Math.PI * (phase - Math.floor(phase)))) ** 2.6
  if (ridge < 0.02) {
    return 0
  }
  const presence = smoothstep(0.36, 0.72, fbm(x / 1300 + 17, y / 900 - 5 + time * 0.006))
  return ridge * (0.25 + 0.75 * presence)
}

/**
 * The light on the wall, one colour per cell: the ground, the currents under it, each window's
 * work light, waves, and the cursor's own light. The renderers draw it as dots: a cell's alpha
 * says how much of its colour is light, which decides how many dots are lit there. Without a
 * clock (`timeSeconds` null: reduced motion, ambient motion off, or a lost GPU context) the
 * currents hold still; the lights keep whatever intensity the caller resolved.
 *
 * The fuller the canvas, and the further away it is, the fainter the currents: windows and their
 * status are what matters then.
 */
export function fillWallCells(
  grid: WallGrid,
  palette: WallPalette,
  timeSeconds: number | null,
  {
    out,
    windows = [],
    ripples = [],
    chrome = [],
    current = { x: 0, y: 0 },
    currentSpeed = 1,
    spot = null,
  }: WallCellOptions = {},
): Uint8ClampedArray {
  const count = grid.columns * grid.rows
  const cells = out && out.length === count * 4 ? out : new Uint8ClampedArray(count * 4)
  const moved = new Float32Array(count)
  const weights = PIXEL_WALL[palette.appearance]
  const time = (timeSeconds ?? 0) * currentSpeed
  const [baseR, baseG, baseB] = palette.cell
  const fullness = Math.min(1, windowCoverage(grid, windows, chrome) / FULL_COVERAGE)
  const far = smoothstep(0.5, 0.18, grid.screenCell / grid.worldCell)
  const currentLight =
    weights.currentA * (1 - (1 - QUIET_CURRENT) * fullness) * (1 - (1 - FAR_CURRENT) * far)
  const lastHue = palette.currents.length - 1
  const hueColor: [number, number, number] = [0, 0, 0]
  for (let row = 0, index = 0; row < grid.rows; row++) {
    const y = grid.originY + (row + 0.5) * grid.screenCell + current.y
    for (let column = 0; column < grid.columns; column++, index += 4) {
      cells[index] = baseR
      cells[index + 1] = baseG
      cells[index + 2] = baseB
      const x = grid.originX + (column + 0.5) * grid.screenCell + current.x
      const k = currentAt(x, y, time) * currentLight
      if (k > 0.004) {
        // The hue blends from one current's colour into the next, so they never meet at an edge.
        const position = fbm(x / 1500 + 31, y / 1500) * lastHue
        const from = palette.currents[Math.floor(position)]!
        const to = palette.currents[Math.min(lastHue, Math.floor(position) + 1)]!
        const blend = position - Math.floor(position)
        hueColor[0] = from[0] + (to[0] - from[0]) * blend
        hueColor[1] = from[1] + (to[1] - from[1]) * blend
        hueColor[2] = from[2] + (to[2] - from[2]) * blend
        moved[index / 4] = mixWallCell(cells, index, hueColor, k, 0)
      }
    }
  }
  castWorkLight(cells, moved, grid, windows, palette.cell, weights.workA, timeSeconds)
  for (const ripple of ripples) {
    forEachRingCell(grid, ripple, (column, row, weight) => {
      const cell = row * grid.columns + column
      const k = Math.min(1, (ripple.crest ? 0.92 : 0.8) * ripple.strength * weight)
      moved[cell] = mixWallCell(
        cells,
        cell * 4,
        ripple.crest && palette.appearance === 'dark' ? WHITE : ripple.color,
        k,
        moved[cell]!,
      )
    })
  }
  if (spot && timeSeconds !== null) {
    castCursorSpotlight(cells, moved, grid, palette, spot)
  }
  for (let cell = 0; cell < count; cell++) {
    cells[cell * 4 + 3] = moved[cell]! * 255
  }
  return cells
}
