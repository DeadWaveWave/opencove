import { describe, expect, it } from 'vitest'
import { resolveCoveSceneSize, type CoveScenePalette } from './coveScene'
import { renderCoveStill } from './coveSceneStill'

const palette = (paper: boolean): CoveScenePalette => ({
  paper,
  ground: paper ? [0.91, 0.945, 0.98] : [0.03, 0.05, 0.067],
  deep: [0, 0.4, 0.48],
  light: [0.42, 0.86, 0.99],
  pale: [0.88, 0.97, 1],
})

/** Mean brightness of a box given in fractions of the picture. */
function brightness(
  pixels: Uint32Array,
  size: { width: number; height: number },
  [left, top, right, bottom]: readonly number[],
): number {
  let sum = 0
  let count = 0
  for (let y = Math.floor(top * size.height); y < bottom * size.height; y += 1) {
    for (let x = Math.floor(left * size.width); x < right * size.width; x += 1) {
      const pixel = pixels[y * size.width + x]
      sum += (pixel & 255) + ((pixel >> 8) & 255) + ((pixel >> 16) & 255)
      count += 3
    }
  }
  return sum / count
}

/** The largest step between two pixels side by side in such a box: a point stands out, a glow not. */
function largestStep(
  pixels: Uint32Array,
  size: { width: number; height: number },
  [left, top, right, bottom]: readonly number[],
): number {
  let largest = 0
  for (let y = Math.floor(top * size.height); y < bottom * size.height; y += 1) {
    for (let x = Math.floor(left * size.width); x < right * size.width; x += 1) {
      const pixel = pixels[y * size.width + x]
      const next = pixels[y * size.width + x + 1]
      for (const shift of [0, 8, 16]) {
        largest = Math.max(largest, Math.abs(((pixel >> shift) & 255) - ((next >> shift) & 255)))
      }
    }
  }
  return largest
}

describe('the still picture of the cove', () => {
  it('covers the window in device pixels', () => {
    const size = resolveCoveSceneSize(400, 300, 2)
    expect([size.width, size.height]).toEqual([800, 600])
    expect(renderCoveStill(size, palette(false))).toHaveLength(800 * 600)
  })

  it.each([
    ['dark', false],
    ['light', true],
  ])('lights the horizon and leaves the words above it calm on a %s ground', (_name, paper) => {
    const size = resolveCoveSceneSize(720, 450, 1)
    const pixels = renderCoveStill(size, palette(paper))
    const horizon = brightness(pixels, size, [0.45, 0.6, 0.55, 0.65])
    const words = brightness(pixels, size, [0.4, 0.3, 0.6, 0.44])
    const [red, green, blue] = palette(paper).ground
    const ground = ((red + green + blue) / 3) * 255
    expect(horizon).toBeGreaterThan(words)
    expect(Math.abs(words - ground)).toBeLessThan(12)
    expect(largestStep(pixels, size, [0.4, 0.3, 0.6, 0.44])).toBeLessThan(6)
    expect(largestStep(pixels, size, [0, 0, 0.99, 1])).toBeGreaterThan(40)
  })

  it('draws a very small window', () => {
    const size = resolveCoveSceneSize(1, 1, 1)
    expect(renderCoveStill(size, palette(false)).length).toBe(size.width * size.height)
  })
})
