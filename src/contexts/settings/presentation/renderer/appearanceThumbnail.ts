/**
 * The app in miniature for the appearance picker, as pixel art: a top bar, the sidebar, the dots
 * of the canvas with a current through them, and two windows (a task and an agent), all from the
 * generated Cove theme. System is light and dark split along a stepped diagonal. One unit is one
 * dot; the picker draws it at a whole multiple so every dot lands on whole device pixels.
 */
import { wallThreshold } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallLattice'
import { toCss } from '@shared/design/oklch'
import { generateFamilyTheme, kindRoles, type Appearance } from '@shared/design/themeGenerator'
import { resolveRoleColors } from '@shared/design/themeTokens'

export type AppearanceThumbnailMode = Appearance | 'system'

export const APPEARANCE_THUMBNAIL_SIZE = { width: 42, height: 28 } as const

const { width: W, height: H } = APPEARANCE_THUMBNAIL_SIZE

/** One colour and the whole-cell runs it paints, as a single SVG path. */
export interface AppearanceThumbnailRun {
  color: string
  path: string
}

type Grid = string[][]

function fill(grid: Grid, x: number, y: number, width: number, height: number, color: string) {
  for (let row = y; row < Math.min(H, y + height); row++) {
    for (let column = x; column < Math.min(W, x + width); column++) {
      grid[row]![column] = color
    }
  }
}

function paint(appearance: Appearance): Grid {
  const theme = generateFamilyTheme('cove', appearance)
  const roles = resolveRoleColors(theme)
  const plan = kindRoles(theme, 'plan')
  const ai = kindRoles(theme, 'ai')
  const frame = toCss(roles.frame)
  const slab = toCss(theme.roles.plate)
  const accent = toCss(roles.accent)
  const muted = toCss(roles.textMuted)
  const faint = toCss(roles.textFaint)
  const current = toCss(theme.pixel.currents[0]!)
  const dot = toCss(theme.pixel.dot)

  // The canvas: resting dots, and a current that lights more of them along its way.
  const grid: Grid = Array.from({ length: H }, () => Array<string>(W).fill(toCss(theme.pixel.cell)))
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const light = 0.5 * Math.exp(-(((y - 24 + 0.34 * x + 2 * Math.sin(x / 6)) / 3.4) ** 2))
      if (wallThreshold(x, y) < light) {
        grid[y]![x] = current
      } else if (x % 4 === 0 && y % 4 === 0) {
        grid[y]![x] = dot
      }
    }
  }

  // The top bar, the accent pip of its control at the right end.
  fill(grid, 0, 0, W, 3, frame)
  fill(grid, 37, 1, 3, 1, accent)

  // The sidebar: the current item in accent, two more in faint text.
  fill(grid, 0, 3, 9, H - 3, frame)
  fill(grid, 2, 6, 5, 1, accent)
  fill(grid, 2, 9, 5, 1, faint)
  fill(grid, 2, 12, 4, 1, faint)

  // A task window: its icon in the plan colour, two lines of requirement, three steps of four.
  fill(grid, 12, 6, 14, 13, slab)
  fill(grid, 13, 7, 2, 1, toCss(plan.glyph))
  fill(grid, 14, 11, 8, 1, muted)
  fill(grid, 14, 13, 6, 1, muted)
  for (const [index, x] of [14, 17, 20, 23].entries()) {
    fill(grid, x, 16, 2, 1, toCss(index < 3 ? plan.solid : theme.neutral[6]!))
  }

  // An agent window: its icon in the AI colour, two lines of output and an accent cursor.
  fill(grid, 27, 11, 13, 14, slab)
  fill(grid, 28, 12, 2, 1, toCss(ai.glyph))
  fill(grid, 29, 16, 7, 1, muted)
  fill(grid, 29, 18, 5, 1, muted)
  fill(grid, 29, 20, 2, 1, accent)

  return grid
}

/** System: dark from a stepped diagonal, two rows down for every three columns left. */
function split(light: Grid, dark: Grid): Grid {
  return light.map((row, y) => {
    const darkFrom = W - 3 * (Math.floor(y / 2) + 1)
    return row.map((color, x) => (x >= darkFrom ? dark[y]![x]! : color))
  })
}

const grids = new Map<AppearanceThumbnailMode, Grid>()
const runs = new Map<AppearanceThumbnailMode, readonly AppearanceThumbnailRun[]>()

/** Every cell's colour, row by row. */
export function rasterizeAppearanceThumbnail(mode: AppearanceThumbnailMode): Grid {
  let grid = grids.get(mode)
  if (!grid) {
    grid =
      mode === 'system'
        ? split(rasterizeAppearanceThumbnail('light'), rasterizeAppearanceThumbnail('dark'))
        : paint(mode)
    grids.set(mode, grid)
  }
  return grid
}

/** The miniature as one path of horizontal runs per colour, so it draws in a few elements. */
export function appearanceThumbnailRuns(
  mode: AppearanceThumbnailMode,
): readonly AppearanceThumbnailRun[] {
  const cached = runs.get(mode)
  if (cached) {
    return cached
  }
  const paths = new Map<string, string>()
  rasterizeAppearanceThumbnail(mode).forEach((row, y) => {
    let x = 0
    while (x < W) {
      const color = row[x]!
      let length = 1
      while (x + length < W && row[x + length] === color) {
        length++
      }
      paths.set(color, `${paths.get(color) ?? ''}M${x} ${y}h${length}v1h-${length}z`)
      x += length
    }
  })
  const result = [...paths].map(([color, path]) => ({ color, path }))
  runs.set(mode, result)
  return result
}
