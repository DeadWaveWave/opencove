export type SceneColor = readonly [red: number, green: number, blue: number]

export interface CoveScenePalette {
  /** Ink on paper (a light ground) instead of light on dark water. */
  paper: boolean
  ground: SceneColor
  /** Tones from the darkest points to the brightest, channels 0 to 1. */
  deep: SceneColor
  light: SceneColor
  pale: SceneColor
}

export interface CoveSceneSize {
  /** The canvas in device pixels. */
  width: number
  height: number
  /** One lattice step and the point drawn in it, both whole device pixels so no point blurs. */
  cell: number
  point: number
}

/** Lattice step and point in CSS pixels. */
const CELL = 3
const POINT = 2
/** The moment of the waves a still picture shows. */
export const STILL_TIME = 7.3

const TOKENS = {
  ground: '--cove-app-background',
  deep: '--cove-scene-deep',
  light: '--cove-scene-light',
  pale: '--cove-scene-pale',
} as const

export function resolveCoveSceneSize(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
): CoveSceneSize {
  const cell = Math.max(2, Math.round(CELL * devicePixelRatio))
  return {
    width: Math.max(1, Math.round(cssWidth * devicePixelRatio)),
    height: Math.max(1, Math.round(cssHeight * devicePixelRatio)),
    cell,
    point: Math.min(cell - 1, Math.max(1, Math.round(POINT * devicePixelRatio))),
  }
}

/** The theme's colours; a one-pixel canvas reads whatever notation a theme writes them in. */
export function readCoveScenePalette(element: Element): CoveScenePalette {
  const style = getComputedStyle(element)
  const probe = document.createElement('canvas')
  probe.width = 1
  probe.height = 1
  const context = probe.getContext('2d', { willReadFrequently: true })
  const read = (token: string): SceneColor => {
    if (!context) {
      return [0, 0, 0]
    }
    context.fillStyle = style.getPropertyValue(token).trim()
    context.fillRect(0, 0, 1, 1)
    const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data
    return [red / 255, green / 255, blue / 255]
  }
  const ground = read(TOKENS.ground)
  return {
    paper: 0.2126 * ground[0] + 0.7152 * ground[1] + 0.0722 * ground[2] > 0.5,
    ground,
    deep: read(TOKENS.deep),
    light: read(TOKENS.light),
    pale: read(TOKENS.pale),
  }
}
