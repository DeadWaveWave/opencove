import type { ElectronApplication } from '@playwright/test'

export interface Area {
  x: number
  y: number
  width: number
  height: number
}
type Colour = [red: number, green: number, blue: number]

/** What the display shows in the place of the app window. Areas are in CSS pixels of the window. */
export interface ScreenPhoto {
  png: Buffer
  /** What the system says about capturing the screen. */
  access: string
  colourAt: (x: number, y: number) => Colour
  /** The part of `area` that has the colour, and from where to where it goes sideways. */
  find: (colour: Colour, area: Area) => { share: number; left: number | null; right: number | null }
}

/** Further apart than the colour profile of a display moves one colour. */
const SAME_COLOUR_DISTANCE = 60

/**
 * A picture of the display, not of the window: only the display shows native views the way a
 * person sees them. The window has to be on the display (window mode `inactive`).
 */
export async function photographWindow(electronApp: ElectronApplication): Promise<ScreenPhoto> {
  const photo = await electronApp.evaluate(async electron => {
    const { BrowserWindow, desktopCapturer, screen, systemPreferences } = electron
    const content = BrowserWindow.getAllWindows()[0].getContentBounds()
    const { id, bounds, scaleFactor } = screen.getDisplayMatching(content)
    // Linux has no such permission.
    const access =
      process.platform === 'linux' ? 'not needed' : systemPreferences.getMediaAccessStatus('screen')
    const request = desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round(bounds.width * scaleFactor),
        height: Math.round(bounds.height * scaleFactor),
      },
    })
    const sources = await request.catch(error => {
      throw new Error(`The system gives no picture of the screen (permission: ${access}): ${error}`)
    })
    // Linux gives no display id.
    const source =
      sources.length === 1 ? sources[0] : sources.find(each => each.display_id === String(id))
    if (!source || source.thumbnail.isEmpty()) {
      throw new Error(`No picture of display ${id}; the system offered ${sources.length} screens.`)
    }
    const pixelsPerPoint = source.thumbnail.getSize().width / bounds.width
    const image = source.thumbnail.crop({
      x: Math.round((content.x - bounds.x) * pixelsPerPoint),
      y: Math.round((content.y - bounds.y) * pixelsPerPoint),
      width: Math.round(content.width * pixelsPerPoint),
      height: Math.round(content.height * pixelsPerPoint),
    })
    if (image.isEmpty()) {
      throw new Error(`The app window is not on display ${id}, so no picture can show it.`)
    }
    return {
      ...image.getSize(),
      access,
      pixelsPerPoint,
      bgra: image.toBitmap().toString('base64'),
      png: image.toPNG().toString('base64'),
    }
  })

  const { width, height, pixelsPerPoint } = photo
  const bgra = Buffer.from(photo.bgra, 'base64')
  const colourOfPixel = (column: number, row: number): Colour => {
    const start = (row * width + column) * 4
    return [bgra[start + 2], bgra[start + 1], bgra[start]]
  }
  return {
    png: Buffer.from(photo.png, 'base64'),
    access: photo.access,
    colourAt: (x, y) =>
      colourOfPixel(Math.floor(x * pixelsPerPoint), Math.floor(y * pixelsPerPoint)),
    find: (colour, area) => {
      const [firstColumn, endColumn] = [area.x, area.x + area.width].map(x =>
        Math.min(width, Math.max(0, Math.round(x * pixelsPerPoint))),
      )
      const [firstRow, endRow] = [area.y, area.y + area.height].map(y =>
        Math.min(height, Math.max(0, Math.round(y * pixelsPerPoint))),
      )
      let found = 0
      let [left, right] = [Infinity, -Infinity]
      for (let row = firstRow; row < endRow; row += 1) {
        for (let column = firstColumn; column < endColumn; column += 1) {
          const other = colourOfPixel(column, row)
          if (
            Math.hypot(...other.map((value, index) => value - colour[index])) < SAME_COLOUR_DISTANCE
          ) {
            found += 1
            left = Math.min(left, column)
            right = Math.max(right, column + 1)
          }
        }
      }
      return {
        share: found / Math.max(1, (endColumn - firstColumn) * (endRow - firstRow)),
        left: found > 0 ? left / pixelsPerPoint : null,
        right: found > 0 ? right / pixelsPerPoint : null,
      }
    },
  }
}
