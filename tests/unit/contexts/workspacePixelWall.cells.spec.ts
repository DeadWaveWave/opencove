import { describe, expect, it } from 'vitest'
import type { Rgb } from '../../../src/shared/design/oklch'
import { resolveWallGrid } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallGrid'
import {
  fillWallCells,
  type WallCellOptions,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallCells'
import {
  parseWallColor,
  type WallPalette,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallPalette'
import type { WallLight } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallWorkLight'

const ground: Rgb = [0, 0, 0]
const palette: WallPalette = {
  appearance: 'dark',
  spot: [0, 176, 213],
  cell: ground,
  dot: [46, 63, 78],
  currents: [
    [0, 0, 255],
    [0, 0, 200],
    [0, 0, 160],
  ],
}
/** Currents in the colour of the ground: whatever tints a cell is a window, a wave or the pointer. */
const calm: WallPalette = { ...palette, currents: palette.currents.map(() => ground) }
const grid = resolveWallGrid({ x: 0, y: 0, zoom: 1, width: 1440, height: 900 })
const everywhere = { x: 0, y: 0, width: 1440, height: 900 }

const alphaAt = (cells: Uint8ClampedArray, x: number, y: number, view = grid): number => {
  const column = Math.floor((x - view.originX) / view.screenCell)
  const row = Math.floor((y - view.originY) / view.screenCell)
  return cells[(row * view.columns + column) * 4 + 3]! / 255
}
/** The light `options` add to the currents at a screen point, 0 to 1 within a rounding step. */
function lightFrom(options: WallCellOptions, time: number | null = null, view = grid) {
  const without = fillWallCells(view, calm, time)
  const cells = fillWallCells(view, calm, time, options)
  return (x: number, y: number) =>
    1 - (1 - alphaAt(cells, x, y, view)) / (1 - alphaAt(without, x, y, view))
}
const mean = (cells: Uint8ClampedArray) => {
  let sum = 0
  for (let index = 3; index < cells.length; index += 4) {
    sum += cells[index]!
  }
  return sum / (cells.length / 4) / 255
}
const lit = (light: Partial<WallLight>, rect = { x: 480, y: 300, width: 360, height: 240 }) => ({
  ...rect,
  light: { color: [255, 0, 0] as const, intensity: 0.8, shape: 'working' as const, ...light },
})

describe('pixel wall currents', () => {
  it('light part of an empty canvas and leave the rest dark', () => {
    const cells = fillWallCells(grid, palette, 0)
    expect(cells).toHaveLength(grid.columns * grid.rows * 4)
    let bright = 0
    let dark = 0
    for (let index = 3; index < cells.length; index += 4) {
      bright += cells[index]! > 60 ? 1 : 0
      dark += cells[index]! < 8 ? 1 : 0
    }
    expect(bright / (cells.length / 4)).toBeGreaterThan(0.08)
    expect(dark / (cells.length / 4)).toBeGreaterThan(0.3)
  })

  it('are the same for the same view and time, drift with a clock and rest without one', () => {
    expect(fillWallCells(grid, palette, 12.5)).toEqual(fillWallCells(grid, palette, 12.5))
    expect(fillWallCells(grid, palette, 30)).not.toEqual(fillWallCells(grid, palette, 0))
    expect(fillWallCells(grid, palette, null)).toEqual(fillWallCells(grid, palette, null))
  })

  it('step back as windows fill the canvas, whose share leaves out the shell', () => {
    const half = { ...everywhere, width: 360 }
    const [empty, some, full] = [[], [half], [everywhere]].map(windows =>
      mean(fillWallCells(grid, palette, 0, { windows })),
    )
    expect(some!).toBeLessThan(empty!)
    expect(full!).toBeLessThan(0.25 * empty!)
    // The same window takes a larger share of what a sidebar leaves of the canvas.
    const chrome = [{ x: 960, y: 0, width: 480, height: 900 }]
    expect(mean(fillWallCells(grid, palette, 0, { windows: [half], chrome }))).toBeLessThan(some!)
  })

  it('move with the camera only as far as they are told', () => {
    const base = fillWallCells(grid, palette, 0)
    // One cell of drift is the same picture one cell further on.
    const moved = fillWallCells(grid, palette, 0, { current: { x: grid.screenCell, y: 0 } })
    for (let row = 0; row < grid.rows; row += 5) {
      for (let column = 0; column < grid.columns - 1; column += 7) {
        const at = (row * grid.columns + column) * 4 + 3
        expect(Math.abs(moved[at]! - base[at + 4]!)).toBeLessThanOrEqual(1)
      }
    }
  })

  it('reuse the output buffer when the grid size is unchanged', () => {
    const first = fillWallCells(grid, palette, 1)
    expect(fillWallCells(grid, palette, 2, { out: first })).toBe(first)
  })
})

describe('pixel wall work light', () => {
  // Far from the windows the currents may only have moved this much.
  const NONE = 0.06

  it('takes the colour of the state and fades with distance from the frame', () => {
    const light = lightFrom({ windows: [lit({ shape: 'glow' })] })
    expect(light(480 - 12, 420)).toBeGreaterThan(light(480 - 60, 420))
    expect(light(480 - 60, 420)).toBeGreaterThan(0.1)
    expect(light(480 - 400, 420)).toBeLessThan(NONE)
    const cells = fillWallCells(grid, calm, null, { windows: [lit({ shape: 'glow' })] })
    const at = (17 * grid.columns + 19) * 4
    expect([...cells.slice(at, at + 3)]).toEqual([expect.toSatisfy(red => red > 60), 0, 0])
  })

  it('sends waves outwards while working, and stands still while waiting', () => {
    const swing = (light: Partial<WallLight>) => {
      const values = Array.from({ length: 24 }, (_, step) => {
        // The current under the light holds still, so all that moves is the light.
        const cells = fillWallCells(grid, calm, step * 0.2, {
          windows: [lit(light)],
          currentSpeed: 0,
        })
        const at = (Math.floor(420 / 24) * grid.columns + Math.floor((480 - 60) / 24)) * 4
        return cells[at]!
      })
      return Math.max(...values) - Math.min(...values)
    }
    expect(swing({ shape: 'working' })).toBeGreaterThan(12)
    expect(swing({ shape: 'waiting', intensity: 1 })).toBeLessThanOrEqual(1)
  })

  it('ends at a shore for a window that waits, instead of fading away', () => {
    const light = lightFrom({ windows: [lit({ shape: 'waiting', intensity: 1 })] })
    expect(light(480 - 12, 420)).toBeGreaterThan(0.6)
    expect(light(480 - 130, 420)).toBeLessThan(NONE)
  })

  it('reaches as far on screen for a small far window as people can still see', () => {
    const far = resolveWallGrid({ x: 0, y: 0, zoom: 0.1, width: 1440, height: 900 })
    const window = lit(
      { shape: 'working', intensity: 1 },
      { x: 6000, y: 4000, width: 1600, height: 1000 },
    )
    expect(lightFrom({ windows: [window] }, null, far)(600 - 30, 450)).toBeGreaterThan(0.25)
  })

  it('shares the water: each of many working windows reaches less far', () => {
    const crowd = Array.from({ length: 11 }, (_, index) =>
      lit({}, { x: 4000 + index * 500, y: 4000, width: 360, height: 240 }),
    )
    const alone = lightFrom({ windows: [lit({})] })(480 - 100, 420)
    expect(lightFrom({ windows: [lit({}), ...crowd] })(480 - 100, 420)).toBeLessThan(0.8 * alone)
  })
})

describe('pixel wall waves and pointer', () => {
  const ripple = { x: 600, y: 450, radius: 240, band: 36, strength: 1, color: [0, 255, 0] as const }

  it('light the cells on the wavefront in the wave colour and leave the centre', () => {
    const light = lightFrom({ ripples: [ripple] })
    expect(light(600 + 240, 450)).toBeGreaterThan(0.5)
    expect(light(600, 450)).toBeCloseTo(0, 1)
    expect(light(600 + 400, 450)).toBeCloseTo(0, 1)
  })

  it('crest in white over dark water and in their own colour on paper', () => {
    const color = (appearance: 'dark' | 'light') => {
      const cells = fillWallCells(grid, { ...calm, appearance }, null, {
        ripples: [{ ...ripple, crest: true }],
      })
      const at = (Math.floor(450 / 24) * grid.columns + Math.floor((600 + 240) / 24)) * 4
      return [cells[at]!, cells[at + 1]!]
    }
    expect(color('dark')[0]).toBeGreaterThan(120)
    expect(color('light')[0]).toBe(0)
    expect(color('light')[1]).toBeGreaterThan(120)
  })

  it('follow the pointer with a wide, faint light while ambient motion is on', () => {
    const spot = { x: 700, y: 400 }
    const light = lightFrom({ spot }, 0)
    expect(light(700, 400)).toBeGreaterThan(0.25)
    expect(light(700 + 200, 400)).toBeGreaterThan(0.05)
    expect(light(700 + 440, 400)).toBeCloseTo(0, 1)
    expect(fillWallCells(grid, calm, null, { spot })).toEqual(fillWallCells(grid, calm, null))
  })
})

describe('pixel wall light across zoom', () => {
  it.each([13 / 24, 13 / 48, 13 / 96])(
    'keeps the light where it is when the cells double in size at %f',
    boundary => {
      const view = (zoom: number) =>
        resolveWallGrid({
          x: 720 - 600 * zoom,
          y: 450 - 400 * zoom,
          zoom,
          width: 1440,
          height: 900,
        })
      const fine = view(boundary * 1.00001)
      const coarse = view(boundary * 0.99999)
      expect(coarse.worldCell).toBe(2 * fine.worldCell)
      const windows = [
        lit({ shape: 'working' }),
        lit({ shape: 'waiting' }, { ...everywhere, x: 1200 }),
      ]
      const a = fillWallCells(fine, palette, 0, { windows })
      const b = fillWallCells(coarse, palette, 0, { windows })
      expect(mean(b)).toBeCloseTo(mean(a), 1)
    },
  )
})

describe('pixel wall colours', () => {
  it('parse the formats computed styles return', () => {
    expect(parseWallColor('#11181e')).toEqual([17, 24, 30])
    expect(parseWallColor('#abc')).toEqual([170, 187, 204])
    expect(parseWallColor(' rgb(5, 9, 12) ')).toEqual([5, 9, 12])
    expect(parseWallColor('rgba(5 9 12 / 0.5)')).toEqual([5, 9, 12])
    expect(parseWallColor('var(--missing)')).toBeNull()
    expect(parseWallColor('')).toBeNull()
  })
})
