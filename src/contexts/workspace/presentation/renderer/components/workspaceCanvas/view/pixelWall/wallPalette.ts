import type { Rgb } from '@shared/design/oklch'

export interface WallPalette {
  appearance: 'dark' | 'light'
  /** The cursor's light: accent step 9 (zero-based 8) in both appearances. */
  spot: Rgb
  /** The ground, where there is no light. */
  cell: Rgb
  /** A dot at rest. */
  dot: Rgb
  /** The colours the currents blend between. */
  currents: readonly Rgb[]
}

/** Cove dark, for a theme that does not define the wall tokens. */
const FALLBACK: WallPalette = {
  appearance: 'dark',
  spot: [0, 176, 213],
  cell: [4, 9, 14],
  dot: [46, 63, 78],
  currents: [
    [0, 156, 200],
    [0, 163, 181],
    [87, 139, 213],
  ],
}

export function parseWallColor(value: string): Rgb | null {
  const text = value.trim()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)
  if (hex) {
    const digits = hex[1]!
    const full =
      digits.length === 3
        ? digits
            .split('')
            .map(digit => digit + digit)
            .join('')
        : digits
    const channel = (offset: number) => Number.parseInt(full.slice(offset, offset + 2), 16)
    return [channel(0), channel(2), channel(4)]
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text)
  if (rgb) {
    const channel = (digits: string | undefined) => Math.round(Number(digits))
    return [channel(rgb[1]), channel(rgb[2]), channel(rgb[3])]
  }
  return null
}

function relativeLightness([r, g, b]: Rgb): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

/** The wall's colours come from the theme's `--cove-pixel-*` tokens. */
export function readWallPalette(element: Element): WallPalette {
  const style = getComputedStyle(element)
  const read = (token: string, fallback: Rgb) =>
    parseWallColor(style.getPropertyValue(token)) ?? fallback
  const cell = read('--cove-pixel-cell', FALLBACK.cell)
  const appearance = relativeLightness(cell) > 0.5 ? 'light' : 'dark'
  return {
    appearance,
    spot: read('--cove-pixel-spot', read('--cove-accent', FALLBACK.spot)),
    cell,
    dot: read('--cove-pixel-dot', FALLBACK.dot),
    currents: FALLBACK.currents.map((color, index) =>
      read(`--cove-pixel-current-${index + 1}`, color),
    ),
  }
}

/** Light says what a window does, never what kind of window it is. */
export type WallLightTone = 'working' | 'waiting' | 'failed' | 'done'
export type WallLightPalette = Record<WallLightTone, Rgb>

const LIGHT_FALLBACK: WallLightPalette = {
  working: [108, 220, 253],
  waiting: [242, 183, 72],
  failed: [240, 86, 83],
  done: [192, 200, 209],
}

/** Read from `--cove-wall-light-*`, which the stylesheet maps to status colours. */
export function readWallLightPalette(element: Element): WallLightPalette {
  const style = getComputedStyle(element)
  return Object.fromEntries(
    (Object.keys(LIGHT_FALLBACK) as WallLightTone[]).map(key => [
      key,
      parseWallColor(style.getPropertyValue(`--cove-wall-light-${key}`)) ?? LIGHT_FALLBACK[key],
    ]),
  ) as WallLightPalette
}
