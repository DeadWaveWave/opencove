import { describe, expect, it } from 'vitest'
import {
  packWallChrome,
  placeWallViewport,
  resolveWallChrome,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallChrome'

// A 1440 × 900 window: a 44px top bar and a 332px sidebar around the canvas.
const desktop = {
  width: 1440,
  height: 900,
  canvas: { x: 332, y: 44, width: 1108, height: 856 },
}

describe('pixel wall placement in the window', () => {
  it('moves the flow transform from the canvas corner to the wall corner', () => {
    expect(placeWallViewport({ x: -120, y: 30, zoom: 0.8 }, desktop)).toEqual({
      x: 212,
      y: 74,
      zoom: 0.8,
      width: 1440,
      height: 900,
    })
  })

  it('keeps a world point under the same screen point once the canvas moves', () => {
    const transform = { x: 40, y: -60, zoom: 1.25 }
    const world = { x: 300, y: 200 }
    const onScreen = (canvasX: number) => {
      const placement = { ...desktop, canvas: { ...desktop.canvas, x: canvasX } }
      const view = placeWallViewport(transform, placement)
      // The canvas pixel the point sits on, measured from the wall.
      return world.x * view.zoom + view.x - placement.canvas.x
    }
    // Hiding the sidebar moves the canvas; the point stays on its canvas pixel.
    expect(onScreen(0)).toBe(onScreen(332))
  })
})

describe('pixel wall chrome', () => {
  it('is the top bar and the sidebar: everything on the wall outside the canvas', () => {
    expect(resolveWallChrome(desktop)).toEqual([
      { x: 0, y: 0, width: 1440, height: 44 },
      { x: 0, y: 44, width: 332, height: 856 },
    ])
  })

  it('is only the top bar when the sidebar takes no width', () => {
    expect(
      resolveWallChrome({ ...desktop, canvas: { x: 0, y: 52, width: 1440, height: 848 } }),
    ).toEqual([{ x: 0, y: 0, width: 1440, height: 52 }])
  })

  it('covers every side the canvas leaves open, without overlapping', () => {
    const bands = resolveWallChrome({
      width: 1000,
      height: 800,
      canvas: { x: 100, y: 50, width: 800, height: 700 },
    })
    expect(bands).toEqual([
      { x: 0, y: 0, width: 1000, height: 50 },
      { x: 0, y: 750, width: 1000, height: 50 },
      { x: 0, y: 50, width: 100, height: 700 },
      { x: 900, y: 50, width: 100, height: 700 },
    ])
    expect(bands.reduce((area, band) => area + band.width * band.height, 0)).toBe(
      1000 * 800 - 800 * 700,
    )
  })

  it('is empty when the canvas fills the wall, and clamps a canvas that overflows it', () => {
    expect(
      resolveWallChrome({
        width: 800,
        height: 600,
        canvas: { x: 0, y: 0, width: 800, height: 600 },
      }),
    ).toEqual([])
    expect(
      resolveWallChrome({
        width: 800,
        height: 600,
        canvas: { x: -20, y: 40, width: 900, height: 700 },
      }),
    ).toEqual([{ x: 0, y: 0, width: 800, height: 40 }])
  })

  it('packs the bands as square-cornered frosted glass', () => {
    const glass = packWallChrome(resolveWallChrome(desktop))
    expect(glass.count).toBe(2)
    expect(glass.radius).toBe(0)
    expect(Array.from(glass.rects.subarray(0, 8))).toEqual([0, 0, 1440, 44, 0, 44, 332, 856])
  })
})
