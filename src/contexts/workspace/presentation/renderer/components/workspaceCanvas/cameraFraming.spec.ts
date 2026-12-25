import { describe, expect, it } from 'vitest'
import { frameBounds, isDifferentPlace, isSameCameraView, toCameraView } from './cameraFraming'

const size = { width: 1400, height: 1000 }

describe('camera framing', () => {
  it('reads the canvas point in the middle of the view', () => {
    expect(toCameraView({ x: -300, y: 100, zoom: 0.5 }, size)).toEqual({
      x: 2000,
      y: 800,
      zoom: 0.5,
    })
  })

  it('shows all of what it frames, with air around it', () => {
    const view = frameBounds({ x: 100, y: 0, width: 4000, height: 1000 }, size)
    expect(view.x).toBe(2100)
    expect(view.y).toBe(500)
    expect(4000 * view.zoom).toBeCloseTo(size.width - 96)
  })

  it('keeps what it frames clear of what floats over the right and the bottom edge', () => {
    const bounds = { x: 100, y: 0, width: 4000, height: 1000 }
    const view = frameBounds(bounds, size, { right: 200, bottom: 100 })
    const left = size.width / 2 + (bounds.x - view.x) * view.zoom
    const middle = size.height / 2 + (bounds.y + bounds.height / 2 - view.y) * view.zoom
    expect(left).toBeCloseTo(48)
    expect(left + bounds.width * view.zoom).toBeCloseTo(size.width - 200 - 48)
    expect(middle).toBeCloseTo((size.height - 100) / 2)
  })

  it('keeps text at its own size, and enlarges only what is small', () => {
    expect(frameBounds({ x: 0, y: 0, width: 800, height: 600 }, size).zoom).toBe(1)
    expect(frameBounds({ x: 0, y: 0, width: 200, height: 160 }, size).zoom).toBe(1.5)
    // Nearly as tall as the view: sharp text outranks the full margin.
    expect(frameBounds({ x: 0, y: 0, width: 800, height: 950 }, size).zoom).toBe(1)
    expect(frameBounds({ x: 0, y: 0, width: 800, height: 990 }, size).zoom).toBeLessThan(1)
  })

  it('tells landing on a view from being somewhere else', () => {
    const view = { x: 0, y: 0, zoom: 1 }
    expect(isSameCameraView(view, { x: 1, y: -2, zoom: 1.002 })).toBe(true)
    expect(isSameCameraView(view, { x: 40, y: 0, zoom: 1 })).toBe(false)
    expect(isDifferentPlace(view, { x: 40, y: 0, zoom: 1.1 }, size)).toBe(false)
    expect(isDifferentPlace(view, { x: 400, y: 0, zoom: 1 }, size)).toBe(true)
    expect(isDifferentPlace(view, { x: 0, y: 0, zoom: 0.7 }, size)).toBe(true)
  })
})
