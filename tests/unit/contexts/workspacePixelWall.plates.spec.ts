import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Rgb } from '../../../src/shared/design/oklch'
import { fillWallCells } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallCells'
import { resolveWallGrid } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallGrid'
import type { WallPalette } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallPalette'
import {
  placeLightsOnPlates,
  plateStrength,
  type WallRect,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallPlates'
import {
  castWorkLight,
  type WallLight,
  type WallWindowRect,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallWorkLight'

const ground: Rgb = [0, 0, 0]
const palette: WallPalette = {
  appearance: 'dark',
  spot: ground,
  cell: ground,
  dot: ground,
  currents: [ground, ground, ground],
}
const WORKING: WallLight = { color: [0, 0, 255], intensity: 0.7, shape: 'working' }
const WAITING: WallLight = { color: [255, 0, 0], intensity: 0.9, shape: 'waiting' }

/** One Space at 25%: 400 × 200 px on screen at 500, 300, with a window at its left end. */
const ZOOM = 0.25
const grid = resolveWallGrid({ x: 0, y: 0, zoom: ZOOM, width: 1440, height: 900 })
const onCanvas = (x: number, y: number, width: number, height: number): WallRect => ({
  x: x / ZOOM,
  y: y / ZOOM,
  width: width / ZOOM,
  height: height / ZOOM,
})
const space = onCanvas(500, 300, 400, 200)
const window = onCanvas(506, 306, 100, 188)

/** The colour at a point on screen, 0 to 1 per channel. Currents hold still: only lights move. */
function wallAt(
  windows: WallWindowRect[],
  plates: WallRect[],
  time: number | null = null,
  water = palette,
) {
  const cells = fillWallCells(grid, water, time, {
    windows: placeLightsOnPlates(windows, plates),
    currentSpeed: 0,
  })
  return (x: number, y: number) => {
    const column = Math.floor((x - grid.originX) / grid.screenCell)
    const row = Math.floor((y - grid.originY) / grid.screenCell)
    const at = (row * grid.columns + column) * 4
    return { red: cells[at]! / 255, blue: cells[at + 2]! / 255 }
  }
}

describe('Space plates', () => {
  it('are solid from 60% and gone up close, on the same ramp as the stylesheet', () => {
    const css = readFileSync('src/app/renderer/styles/workspace-space-regions.css', 'utf8')
    const ramp =
      /--cove-space-plate: clamp\(0, \(([\d.]+) - var\(--cove-canvas-zoom\)\) \/ ([\d.]+), 1\);/.exec(
        css,
      )
    expect(ramp).not.toBeNull()
    for (const zoom of [0.05, 0.25, 0.6, 0.7, 0.8, 0.92, 1, 2]) {
      const styled = Math.min(1, Math.max(0, (Number(ramp![1]) - zoom) / Number(ramp![2])))
      expect(plateStrength(zoom)).toBeCloseTo(styled, 6)
    }
    expect(plateStrength(0.6)).toBeCloseTo(1, 6)
    expect(plateStrength(1)).toBe(0)
  })

  it('belong to the lit windows on them: the outermost Space, by the centre of the window', () => {
    const inner = onCanvas(502, 302, 120, 196)
    const lit = { ...window, light: WORKING }
    const outside = { ...onCanvas(100, 100, 80, 80), light: WAITING }
    const placed = placeLightsOnPlates([lit, window, outside], [inner, space])
    expect(placed[0]).toEqual({ ...lit, plate: space })
    // Nothing to place: a dark window, and one on the bare canvas.
    expect(placed[1]).toBe(window)
    expect(placed[2]).toBe(outside)
  })
})

describe('light around a plate', () => {
  it('starts at the edge of the Space and fades out smoothly', () => {
    const at = wallAt([{ ...window, light: WAITING }], [space])
    const outwards = [10, 40, 70, 100, 130].map(step => at(500 - step, 400).red)
    expect(outwards[0]).toBeGreaterThan(0.4)
    for (let index = 1; index < outwards.length; index++) {
      expect(outwards[index]!).toBeLessThan(outwards[index - 1]!)
    }
    expect(at(500 - 200, 400).red).toBe(0)
  })

  it('goes all the way round, and is brightest beside the window that casts it', () => {
    const at = wallAt([{ ...window, light: WAITING }], [space])
    const near = at(500 - 10, 400).red
    const farSide = at(900 + 10, 400).red
    expect(farSide).toBeGreaterThan(0.12)
    expect(farSide).toBeLessThan(0.7 * near)
    // Without the Space the light would end long before that side.
    expect(wallAt([{ ...window, light: WAITING }], [])(900 + 10, 400).red).toBe(0)
  })

  it('keeps one colour where two lights meet', () => {
    const neighbour = onCanvas(80, 300, 400, 200)
    const at = wallAt(
      [
        { ...onCanvas(374, 306, 100, 188), light: WORKING },
        { ...window, light: WAITING },
      ],
      [neighbour, space],
    )
    const between = at(490, 400)
    expect(between.red).toBeGreaterThan(0.35)
    expect(between.blue).toBeLessThan(0.25 * between.red)
  })

  it('keeps its colour over a current, and adds to it', () => {
    const blue: Rgb = [0, 0, 255]
    const water: WallPalette = { ...palette, currents: [blue, blue, blue] }
    const before = wallAt([], [], null, water)
    const after = wallAt([{ ...window, light: WAITING }], [space], null, water)
    let currents = 0
    for (let x = 400; x < 500; x += 14) {
      for (let y = 200; y < 600; y += 14) {
        const [current, both] = [before(x, y), after(x, y)]
        if (current.blue > 0.1 && both.red > 0.3) {
          currents++
          expect(both.blue).toBeLessThan(0.35 * both.red)
          expect(both.red + both.blue).toBeGreaterThan(current.blue)
        }
      }
    }
    expect(currents).toBeGreaterThan(5)
  })

  it('holds back once cards say what their windows do', () => {
    const besideWindowAt = (zoom: number): number => {
      const wall = resolveWallGrid({ x: 0, y: 0, zoom, width: 1440, height: 900 })
      const count = wall.columns * wall.rows
      const cells = new Uint8ClampedArray(count * 4)
      const frame = { x: 600 / zoom, y: 300 / zoom, width: 200 / zoom, height: 200 / zoom }
      const windows = [{ ...frame, light: WAITING }]
      castWorkLight(cells, new Float32Array(count), wall, windows, ground, 1, null)
      return Math.max(...cells)
    }
    const live = besideWindowAt(1)
    for (const zoom of [0.6, 0.42, 0.25, 0.1]) {
      expect(besideWindowAt(zoom) / live).toBeCloseTo(0.5, 1)
    }
  })

  it('from far away says only the loudest thing that happens in the Space', () => {
    const far = 0.14
    const farGrid = resolveWallGrid({ x: 0, y: 0, zoom: far, width: 1440, height: 900 })
    const cells = fillWallCells(farGrid, palette, null, {
      windows: placeLightsOnPlates(
        [
          { ...window, light: WORKING },
          { ...onCanvas(790, 306, 100, 188), light: WAITING },
        ],
        [space],
      ),
    })
    const total = [0, 0, 0]
    cells.forEach((value, index) => {
      if (index % 4 < 3) {
        total[index % 4]! += value
      }
    })
    expect(total[0]).toBeGreaterThan(0)
    expect(total[2]).toBe(0)
  })

  it('breathes slowly while work goes on and holds still while something waits', () => {
    const levels = (light: WallLight, channel: 'red' | 'blue') =>
      Array.from(
        { length: 40 },
        (_, step) => wallAt([{ ...window, light }], [space], step * 0.2)(490, 400)[channel],
      )
    const breathing = levels(WORKING, 'blue')
    expect(Math.max(...breathing) - Math.min(...breathing)).toBeGreaterThan(0.04)
    for (let step = 1; step < breathing.length; step++) {
      expect(Math.abs(breathing[step]! - breathing[step - 1]!)).toBeLessThan(0.03)
    }
    expect(new Set(levels(WAITING, 'red')).size).toBe(1)
  })
})
