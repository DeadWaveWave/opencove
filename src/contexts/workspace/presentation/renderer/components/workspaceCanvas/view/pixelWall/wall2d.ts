import type { WallFallbackSurface, WallFrame } from './wallFrame'
import { paintWallDots } from './wallDots'
import { WALL_TONE } from './wallTone'

/**
 * The wall on Canvas 2D, at one pixel per CSS pixel. The cells go into a canvas one pixel each,
 * which is scaled up smoothly as the wash under the dots and as the glass behind windows and the
 * shell's chrome; the dots are painted into an image of their own and laid between the two.
 */
export function createWall2d(canvas: HTMLCanvasElement): WallFallbackSurface {
  const context = canvas.getContext('2d', { alpha: false })
  const source = document.createElement('canvas')
  const sourceContext = source.getContext('2d')
  const dots = document.createElement('canvas')
  const dotsContext = dots.getContext('2d')
  let image: ImageData | null = null
  let dotsImage: ImageData | null = null
  let dotsPixels = new Uint32Array(0)

  return {
    draw(frame: WallFrame): void {
      if (!context || !sourceContext || !dotsContext) {
        return
      }
      const { grid } = frame
      const width = Math.round(frame.width)
      const height = Math.round(frame.height)
      if (canvas.width !== width) {
        canvas.width = width
      }
      if (canvas.height !== height) {
        canvas.height = height
      }
      canvas.hidden = false
      if (width === 0 || height === 0 || grid.columns === 0 || grid.rows === 0) {
        return
      }
      if (source.width !== grid.columns || source.height !== grid.rows || !image) {
        source.width = grid.columns
        source.height = grid.rows
        image = sourceContext.createImageData(grid.columns, grid.rows)
      }
      image.data.set(frame.cells)
      // Here a cell is only its colour; how much of it is light has done its work in the dots.
      for (let index = 3; index < image.data.length; index += 4) {
        image.data[index] = 255
      }
      sourceContext.putImageData(image, 0, 0)
      if (dots.width !== width || dots.height !== height || !dotsImage) {
        dots.width = width
        dots.height = height
        dotsImage = dotsContext.createImageData(width, height)
        dotsPixels = new Uint32Array(dotsImage.data.buffer)
      }
      paintWallDots(dotsPixels, width, height, frame)
      dotsContext.putImageData(dotsImage, 0, 0)

      const [r, g, b] = frame.ground
      const drawWash = (share: number) => {
        context.globalAlpha = 1
        context.fillStyle = `rgb(${r} ${g} ${b})`
        context.fillRect(0, 0, width, height)
        context.globalAlpha = share
        context.imageSmoothingEnabled = true
        context.drawImage(
          source,
          grid.originX,
          grid.originY,
          grid.columns * grid.screenCell,
          grid.rows * grid.screenCell,
        )
        context.globalAlpha = 1
      }
      drawWash(WALL_TONE.glow)
      context.drawImage(dots, 0, 0)
      for (const glass of [frame.glass, frame.chrome]) {
        if (glass.count === 0) {
          continue
        }
        context.save()
        context.beginPath()
        for (let index = 0; index < glass.count; index++) {
          const [x, y, w, h] = glass.rects.subarray(index * 4, index * 4 + 4)
          context.roundRect(x!, y!, w!, h!, glass.radius)
        }
        context.clip()
        drawWash(WALL_TONE.frost)
        context.restore()
      }
    },
    clear(): void {
      canvas.hidden = true
      context?.clearRect(0, 0, canvas.width, canvas.height)
    },
    dispose(): void {
      image = null
      dotsImage = null
      dotsPixels = new Uint32Array(0)
      source.width = 0
      source.height = 0
      dots.width = 0
      dots.height = 0
    },
  }
}
