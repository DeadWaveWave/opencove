import { describe, expect, it } from 'vitest'
import { toCss } from '@shared/design/oklch'
import { generateFamilyTheme, kindRoles } from '@shared/design/themeGenerator'
import { resolveRoleColors } from '@shared/design/themeTokens'
import {
  APPEARANCE_THUMBNAIL_SIZE,
  appearanceThumbnailRuns,
  rasterizeAppearanceThumbnail,
} from './appearanceThumbnail'

const { width: W, height: H } = APPEARANCE_THUMBNAIL_SIZE

function colours(appearance: 'dark' | 'light') {
  const theme = generateFamilyTheme('cove', appearance)
  const roles = resolveRoleColors(theme)
  const plan = kindRoles(theme, 'plan')
  const ai = kindRoles(theme, 'ai')
  return {
    frame: toCss(roles.frame),
    accent: toCss(roles.accent),
    dot: toCss(theme.pixel.dot),
    current: toCss(theme.pixel.currents[0]!),
    cell: toCss(theme.pixel.cell),
    slab: toCss(theme.roles.plate),
    planGlyph: toCss(plan.glyph),
    planSolid: toCss(plan.solid),
    stepOff: toCss(theme.neutral[6]!),
    aiGlyph: toCss(ai.glyph),
  }
}

describe('appearanceThumbnail', () => {
  it.each(['dark', 'light'] as const)(
    'draws the %s app in miniature from the generated Cove colours',
    appearance => {
      const grid = rasterizeAppearanceThumbnail(appearance)
      const c = colours(appearance)
      expect(grid).toHaveLength(H)
      grid.forEach(row => expect(row).toHaveLength(W))

      // The top bar, with an accent pip at its right end.
      expect(grid[1]![5]).toBe(c.frame)
      expect(grid[1]![38]).toBe(c.accent)
      // The sidebar, its current item in accent.
      expect(grid[20]![4]).toBe(c.frame)
      expect(grid[6]![3]).toBe(c.accent)
      // The canvas: resting dots on the ground, and a current between the windows.
      expect(grid[24]![12]).toBe(c.dot)
      expect(grid[26]![13]).toBe(c.cell)
      expect(grid.flat().filter(color => color === c.current).length).toBeGreaterThan(20)
      // A task window: a neutral slab, its icon in the plan colour, three steps done of four.
      expect(grid[7]![20]).toBe(c.slab)
      expect(grid[7]![13]).toBe(c.planGlyph)
      expect(grid[16]![14]).toBe(c.planSolid)
      expect(grid[16]![20]).toBe(c.planSolid)
      expect(grid[16]![23]).toBe(c.stepOff)
      // An agent window: a neutral slab, its icon in the AI colour, an accent cursor.
      expect(grid[12]![28]).toBe(c.aiGlyph)
      expect(grid[22]![35]).toBe(c.slab)
      expect(grid[20]![29]).toBe(c.accent)
    },
  )

  it('splits system along a stepped diagonal: light up and left, dark down and right', () => {
    const grid = rasterizeAppearanceThumbnail('system')
    const light = rasterizeAppearanceThumbnail('light')
    const dark = rasterizeAppearanceThumbnail('dark')

    expect(grid[0]![0]).toBe(light[0]![0])
    expect(grid[0]![W - 1]).toBe(dark[0]![W - 1])
    expect(grid[H - 1]).toEqual(dark[H - 1])
    // Each step is two rows down and three columns left.
    expect(grid[0]![38]).toBe(light[0]![38])
    expect(grid[0]![39]).toBe(dark[0]![39])
    expect(grid[2]![35]).toBe(light[2]![35])
    expect(grid[2]![36]).toBe(dark[2]![36])
  })

  it.each(['dark', 'light', 'system'] as const)(
    'paints every %s cell exactly once, one path of runs per colour',
    mode => {
      const runs = appearanceThumbnailRuns(mode)
      const grid = rasterizeAppearanceThumbnail(mode)
      expect(new Set(runs.map(run => run.color)).size).toBe(runs.length)

      let painted = 0
      for (const run of runs) {
        for (const match of run.path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
          const [x, y, length] = [Number(match[1]), Number(match[2]), Number(match[3])]
          for (let i = 0; i < length; i++) {
            expect(grid[y]![x + i]).toBe(run.color)
          }
          painted += length
        }
      }
      expect(painted).toBe(W * H)
    },
  )

  it('draws the same miniature each time it is asked', () => {
    expect(appearanceThumbnailRuns('dark')).toBe(appearanceThumbnailRuns('dark'))
  })
})
