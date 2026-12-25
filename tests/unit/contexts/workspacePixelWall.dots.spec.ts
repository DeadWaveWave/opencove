import { describe, expect, it } from 'vitest'
import { paintWallDots } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallDots'
import { resolveWallGrid } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallGrid'
import {
  resolveWallLattice,
  WALL_DOT,
  WALL_PATTERN,
  WALL_REST_STEP,
  wallThreshold,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallLattice'

const SIZE = 384
const ground = [0, 0, 0] as const
const dot = [60, 60, 60] as const
const at = (zoom: number, x = 0, y = 0) => ({ x, y, zoom, width: SIZE, height: SIZE })

/** The picture, one RGBA pixel per element, for an even light or one that depends on x. */
function paint(view: ReturnType<typeof at>, light: number | ((x: number) => number)): Uint32Array {
  const grid = resolveWallGrid(view)
  const cells = new Uint8ClampedArray(grid.columns * grid.rows * 4)
  for (let index = 0; index < cells.length; index += 4) {
    const x = grid.originX + (((index / 4) % grid.columns) + 0.5) * grid.screenCell
    const here = typeof light === 'number' ? light : light(x)
    cells[index + 1] = 255 * here
    cells[index + 3] = 255 * here
  }
  const out = new Uint32Array(SIZE * SIZE)
  paintWallDots(out, SIZE, SIZE, { grid, cells, lattice: resolveWallLattice(view), ground, dot })
  return out
}
const alpha = (pixel: number) => (pixel >>> 24) / 255
const coverage = (out: Uint32Array) =>
  out.reduce((sum, pixel) => sum + alpha(pixel), 0) / out.length

describe('pixel wall lattice', () => {
  it('keeps points about one dot apart on screen at every zoom', () => {
    for (let zoom = 0.05; zoom < 4; zoom *= 1.03) {
      const { pitch } = resolveWallLattice(at(zoom))
      expect(pitch).toBeGreaterThan((WALL_DOT * Math.SQRT2) / 2)
      expect(pitch).toBeLessThanOrEqual(WALL_DOT * Math.SQRT2)
      // The points stand on the canvas: their world spacing only ever halves.
      expect(Math.log2(pitch / (1.5 * zoom)) % 1).toBeCloseTo(0, 8)
    }
  })

  it('rests on the 24px canvas grid at 100%', () => {
    const lattice = resolveWallLattice(at(1, 7, 11))
    expect(lattice.pitch * WALL_REST_STEP).toBe(24)
    expect((lattice.originX - 7) % 24).toBeCloseTo(0)
    expect((lattice.originY - 11) % 24).toBeCloseTo(0)
  })

  it('starts every pattern just before the corner, wherever the camera is', () => {
    for (const x of [-1e6, -4321.5, 0, 77, 9e5]) {
      const { originX, pitch } = resolveWallLattice(at(0.7, x))
      expect(originX).toBeLessThanOrEqual(0)
      expect(originX).toBeGreaterThanOrEqual(-WALL_PATTERN * pitch)
    }
  })

  it('orders every point of the pattern once, the coarse lattice before the finer one', () => {
    const values = new Set<number>()
    for (let row = 0; row < WALL_PATTERN; row++) {
      for (let column = 0; column < WALL_PATTERN; column++) {
        values.add(wallThreshold(column, row))
      }
    }
    expect(values.size).toBe(WALL_PATTERN ** 2)
    expect(Math.max(...values)).toBeLessThan(1)
    for (let row = 0; row < WALL_PATTERN / 2; row++) {
      for (let column = 0; column < WALL_PATTERN / 2; column++) {
        // Self-similar: this is why zooming in grows dots between the old ones.
        expect(wallThreshold(2 * column, 2 * row)).toBeCloseTo(wallThreshold(column, row) / 4, 3)
      }
    }
  })
})

describe('pixel wall dots', () => {
  it('shows only the resting dots without light', () => {
    const out = paint(at(1), 0)
    const lit = [...out.entries()].filter(([, pixel]) => pixel !== 0)
    expect(lit).toHaveLength(((SIZE / 24) * WALL_DOT) ** 2)
    for (const [index] of lit) {
      expect([0, 23]).toContain((index % SIZE) % 24)
      expect([0, 23]).toContain(Math.floor(index / SIZE) % 24)
    }
  })

  it('lights more dots, never bigger ones, as the light grows', () => {
    const steps = [0.1, 0.25, 0.4, 0.6, 0.8, 1].map(light => coverage(paint(at(1.2), light)))
    for (let index = 1; index < steps.length; index++) {
      expect(steps[index]!).toBeGreaterThan(steps[index - 1]!)
    }
    expect(steps.at(-1)!).toBeLessThan(0.6)
  })

  it('lights each place by its own light, whatever shines beside it', () => {
    const view = at(1.2, 5, 9)
    const [left, right] = [SIZE / 3, (SIZE / 3) * 2]
    // Light passes from one cell to the next, so the borders themselves are left out.
    const border = 2 * resolveWallGrid(view).screenCell
    const band = paint(view, x => (x > left && x < right ? 1 : 0))
    const differs = (expected: Uint32Array, from: number, to: number) =>
      band.findIndex((pixel, index) => {
        const x = index % SIZE
        return x >= from && x < to && pixel !== expected[index]
      })
    expect(differs(paint(view, 1), left + border, right - border)).toBe(-1)
    expect(differs(paint(view, 0), 0, left - border)).toBe(-1)
    expect(differs(paint(view, 0), right + border, SIZE)).toBe(-1)
  })

  it('keeps its brightness and its dots when the lattice divides', () => {
    // 1.5 world px × zoom crosses 2√2 screen px here.
    const boundary = (WALL_DOT * Math.SQRT2) / 1.5
    for (const light of [0, 0.3, 0.6, 1]) {
      const before = paint(at(boundary * 0.99999), light)
      const after = paint(at(boundary * 1.00001), light)
      expect(coverage(after)).toBeCloseTo(coverage(before), 1)
      const changed = before.reduce(
        (sum, pixel, index) => sum + Math.abs(alpha(pixel) - alpha(after[index]!)),
        0,
      )
      expect(changed / before.length).toBeLessThan(0.02)
    }
  })

  it("takes the light's colour where there is light and its own where there is none", () => {
    const channel = (pixel: number, index: number) => (pixel >>> (8 * index)) & 255
    const resting = paint(at(1), 0).find(pixel => pixel !== 0)!
    expect([0, 1, 2].map(index => channel(resting, index))).toEqual([...dot])
    const bright = paint(at(1), 1).find(pixel => alpha(pixel) === 1)!
    expect([0, 1, 2].map(index => channel(bright, index))).toEqual([0, 255, 0])
  })

  it('keeps a full colour in its own channel when a cell was rounded up', () => {
    const view = at(0.3)
    const grid = resolveWallGrid(view)
    const cells = new Uint8ClampedArray(grid.columns * grid.rows * 4)
    for (let index = 0; index < cells.length; index += 4) {
      cells[index] = 129
      cells[index + 3] = 128
    }
    const out = new Uint32Array(SIZE * SIZE)
    const black = [0, 0, 0] as const
    const lattice = resolveWallLattice(view)
    paintWallDots(out, SIZE, SIZE, { grid, cells, lattice, ground: black, dot: black })
    expect(out.some(pixel => (pixel & 255) > 100)).toBe(true)
    expect(out.some(pixel => ((pixel >>> 8) & 0xffff) !== 0)).toBe(false)
  })
})
