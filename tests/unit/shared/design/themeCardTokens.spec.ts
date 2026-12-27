import { describe, expect, it } from 'vitest'
import { contrastRatio, rgbToOklab } from '../../../../src/shared/design/oklch'
import {
  CARD_TONES,
  cardRampTokens,
  cardRamps,
} from '../../../../src/shared/design/themeCardTokens'
import { THEME_FAMILIES, generateFamilyTheme } from '../../../../src/shared/design/themeGenerator'

const families = Object.keys(THEME_FAMILIES) as (keyof typeof THEME_FAMILIES)[]
const appearances = ['dark', 'light'] as const

describe('collapsed card ramps', () => {
  it.each(appearances)('match lightness per level across kinds in %s', ap => {
    const ramps = cardRamps(generateFamilyTheme('cove', ap))
    const kinds = CARD_TONES.filter(tone => tone !== 'waiting')
    for (let level = 0; level < 6; level++) {
      const values = kinds.map(tone => rgbToOklab(ramps[tone].levels[level]!)[0])
      // sRGB rounding and gamut clipping leave a sliver; the eye sees one density.
      expect(Math.max(...values) - Math.min(...values)).toBeLessThan(0.012)
    }
  })

  it.each(appearances)('rise in contrast with the plate level by level in %s', ap => {
    for (const ramp of Object.values(cardRamps(generateFamilyTheme('cove', ap)))) {
      const ratios = ramp.levels.map(color => contrastRatio(color, ramp.plate))
      ratios.slice(1).forEach((ratio, index) => expect(ratio).toBeGreaterThan(ratios[index]!))
    }
  })

  it('keeps waiting amber brighter than the kinds, so it stays the call', () => {
    for (const ap of appearances) {
      const ramps = cardRamps(generateFamilyTheme('cove', ap))
      const amber = rgbToOklab(ramps.waiting.levels[3]!)[0]
      const kind = rgbToOklab(ramps.ai.levels[3]!)[0]
      expect(amber).toBeGreaterThan(kind + 0.1)
    }
  })

  it('emits a full ramp and plate for every tone, and the card chrome, in every theme family', () => {
    for (const family of families) {
      for (const ap of appearances) {
        const tokens = cardRampTokens(generateFamilyTheme(family, ap))
        expect(Object.keys(tokens)).toHaveLength(CARD_TONES.length * 7 + 4)
        expect(tokens['--cove-card-waiting-plate']).toMatch(/^rgb\(/)
        for (const name of ['shadow', 'shadow-hover', 'edge', 'edge-hover']) {
          expect(tokens[`--cove-card-${name}`]).toMatch(/rgb\(/)
        }
      }
    }
  })
})
