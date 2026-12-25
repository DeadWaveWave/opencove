// @vitest-environment node

import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss from 'postcss'
import * as prettier from 'prettier'
import { describe, expect, it } from 'vitest'
import { PLUGIN_THEME_TOKENS } from '@contexts/plugins/domain/pluginThemeTypes'
import { contrastRatio, rgbToOklab, type Rgb } from '@shared/design/oklch'
import {
  GLASS,
  THEME_FAMILY_LIST,
  generateFamilyTheme,
  type Appearance,
} from '@shared/design/themeGenerator'
import { glanceColors } from '@shared/design/themeGlanceTokens'
import {
  renderFamilyStylesheet,
  resolveRoleColors,
  terminalScopeTokens,
  themeTokens,
} from '@shared/design/themeTokens'

const STYLES_DIR = resolve(__dirname, '../../../../src/app/renderer/styles')
const GENERATED_DIR = resolve(STYLES_DIR, 'themes/generated')
const FAMILIES = THEME_FAMILY_LIST.map(family => family.id)
const APPEARANCES: Appearance[] = ['dark', 'light']
const CASES = FAMILIES.flatMap(family => APPEARANCES.map(appearance => ({ family, appearance })))

const hex = (c: Rgb): string => `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`
const LITERAL_COLOR = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i
// The mask colour only feeds mask luminance.
const THEME_INDEPENDENT = /^--cove-mask-opaque$/

/** Standard-theme colours in base.css that would show through a family that does not replace them. */
function baseLiteralColorTokens(): string[] {
  const root = postcss.parse(readFileSync(resolve(STYLES_DIR, 'base.css'), 'utf8'))
  const names = new Set<string>()
  root.walkRules(rule => {
    if (rule.selector !== ':root' && rule.selector !== ":root[data-cove-theme='light']") {
      return
    }
    rule.walkDecls(/^--cove-/, decl => {
      if (LITERAL_COLOR.test(decl.value) && !THEME_INDEPENDENT.test(decl.prop)) {
        names.add(decl.prop)
      }
    })
  })
  return [...names].sort()
}

describe('generated theme tokens', () => {
  it.each(CASES)(
    'defines every v1 public token for $family/$appearance',
    ({ family, appearance }) => {
      const tokens = themeTokens(generateFamilyTheme(family, appearance))
      expect(PLUGIN_THEME_TOKENS.filter(token => !(token in tokens))).toEqual([])
    },
  )

  it.each(CASES)(
    'tints acrylic with the alpha the contrast matrix checks for $family/$appearance',
    ({ family, appearance }) => {
      const tokens = themeTokens(generateFamilyTheme(family, appearance))
      expect(tokens['--cove-glass-acrylic']).toBe(`${Math.round(GLASS[appearance].acrylic * 100)}%`)
      expect(tokens['--cove-acrylic-surface']).toContain('var(--cove-glass-acrylic)')
    },
  )

  it.each(CASES)(
    'makes every window one solid neutral slab, the terminal included, for $family/$appearance',
    ({ family, appearance }) => {
      const theme = generateFamilyTheme(family, appearance)
      const tokens = themeTokens(theme)
      expect(tokens['--cove-node-surface']).toBe(hex(theme.roles.plate))
      expect(tokens['--cove-terminal-background']).toBe(tokens['--cove-node-surface'])
      expect(tokens['--cove-terminal-node-surface']).toBe('var(--cove-terminal-background)')
      // Kinds show in their icon only: no slab of a kind's own.
      expect(
        Object.keys(tokens).filter(name => /^--cove-(kind|card)-\w+-plate$/.test(name)),
      ).toEqual([])
      // Neutral, with a cast too faint to name: the theme's own in dark, warm paper in light.
      const [L, a, b] = rgbToOklab(theme.roles.plate)
      expect(Math.hypot(a, b)).toBeGreaterThan(0.001)
      expect(Math.hypot(a, b)).toBeLessThanOrEqual(0.016)
      expect(appearance === 'dark' ? b < 0 : b > 0).toBe(true)
      // It still parts from the canvas it lies on.
      const canvas = rgbToOklab(theme.roles.canvas)[0]
      expect(L - canvas).toBeGreaterThanOrEqual(0.03)
    },
  )

  it.each(CASES)(
    'puts grain on acrylic and nothing on windows for $family/$appearance',
    ({ family, appearance }) => {
      const tokens = themeTokens(generateFamilyTheme(family, appearance))
      // The grain image is drawn at startup (bootstrap/installGlassGrain.ts); before that, and in
      // tests, there is none.
      expect(tokens['--cove-glass-grain']).toBe(`var(--cove-glass-grain-${appearance}, none)`)
      expect(tokens['--cove-acrylic-grain']).toBe('var(--cove-glass-grain)')
      expect(tokens['--cove-node-background-image']).toBe('none')
    },
  )

  it.each(CASES)(
    'references only tokens it defines for $family/$appearance',
    ({ family, appearance }) => {
      const tokens = themeTokens(generateFamilyTheme(family, appearance))
      const references = Object.values(tokens).flatMap(value =>
        [...value.matchAll(/var\((--cove-[a-z0-9-]+)\)/g)].map(match => match[1]!),
      )
      expect(references.filter(reference => !(reference in tokens))).toEqual([])
    },
  )

  it.each(CASES)(
    'keeps role colours readable for $family/$appearance',
    ({ family, appearance }) => {
      const roles = resolveRoleColors(generateFamilyTheme(family, appearance))
      const failures: string[] = []
      const check = (id: string, foreground: Rgb, background: Rgb, min: number) => {
        const ratio = contrastRatio(foreground, background)
        if (ratio < min) {
          failures.push(`${id}: ${ratio.toFixed(2)} < ${min}`)
        }
      }
      const backgrounds = [
        ['canvas', roles.canvas],
        ['elevated', roles.elevated],
        ['window', roles.frame],
      ] as const
      for (const [name, background] of backgrounds) {
        check(`text / ${name}`, roles.text, background, 4.5)
        check(`muted / ${name}`, roles.textMuted, background, 4.5)
        check(`accent text / ${name}`, roles.accentText, background, 4.5)
        check(`faint / ${name}`, roles.textFaint, background, 4.5)
        check(`focus ring / ${name}`, roles.focusRing, background, 3)
      }
      check('on accent / accent', roles.onAccent, roles.accent, 4.5)
      check('terminal text / terminal', roles.terminalForeground, roles.terminalBackground, 4.5)
      check('terminal cursor / terminal', roles.terminalCursor, roles.terminalBackground, 3)
      expect(failures).toEqual([])
    },
  )

  it.each(CASES)(
    'keeps text readable on a card for $family/$appearance',
    ({ family, appearance }) => {
      const theme = generateFamilyTheme(family, appearance)
      const { text, textMuted, textFaint } = resolveRoleColors(theme)
      const weak = Object.entries(glanceColors(theme)).flatMap(([name, ground]) =>
        Object.entries({ text, textMuted, textFaint })
          .filter(([, ink]) => contrastRatio(ink, ground) < 4.5)
          .map(([ink]) => `${ink} on ${name}`),
      )
      expect(weak).toEqual([])
    },
  )

  it('writes amber words in the amber made for text', () => {
    // --cove-status-waiting draws lines and fills; as ink it is only 3.6:1 on the light window.
    const inked = readdirSync(STYLES_DIR)
      .filter(name => name.endsWith('.css'))
      .filter(name => {
        const root = postcss.parse(readFileSync(resolve(STYLES_DIR, name), 'utf8'))
        let found = false
        root.walkDecls('color', decl => {
          found ||= decl.value.includes('var(--cove-status-waiting)')
        })
        return found
      })
    expect(inked).toEqual([])
  })

  it.each(CASES)(
    'replaces every literal colour base.css declares for $family/$appearance',
    ({ family, appearance }) => {
      const tokens = themeTokens(generateFamilyTheme(family, appearance))
      expect(baseLiteralColorTokens().filter(token => !(token in tokens))).toEqual([])
    },
  )

  it.each(FAMILIES)(
    'gives dark %s terminal windows its own resolved palette in either shell appearance',
    family => {
      // terminal-node.theme-opencode.css re-declares these on every dark terminal window.
      const shadowed = new Set<string>()
      postcss
        .parse(readFileSync(resolve(STYLES_DIR, 'terminal-node.theme-opencode.css'), 'utf8'))
        .walkDecls(/^--cove-/, decl => {
          shadowed.add(decl.prop)
        })
      const dark = generateFamilyTheme(family, 'dark')
      const scope = terminalScopeTokens(dark)
      expect([...shadowed].filter(token => !(token in scope))).toEqual([])
      // Everything resolves without the shell's scales, and the frame is the terminal's own dark.
      expect(Object.entries(scope).filter(([, value]) => value.includes('var('))).toEqual([])
      expect(scope['--cove-terminal-background']).toBe(hex(dark.roles.plate))
      expect(scope['--cove-terminal-node-surface']).toBe(scope['--cove-terminal-background'])
    },
  )

  it('keeps exactly one generated stylesheet per family', () => {
    const files = readdirSync(GENERATED_DIR).filter(name => name.endsWith('.css'))
    expect(files.sort()).toEqual(FAMILIES.map(family => `${family}.css`).sort())
  })

  it.each(FAMILIES)('matches the committed %s stylesheet (pnpm design:tokens)', async family => {
    const file = resolve(GENERATED_DIR, `${family}.css`)
    const options = (await prettier.resolveConfig(file)) ?? {}
    const css = await prettier.format(renderFamilyStylesheet(family), { ...options, parser: 'css' })
    await expect(css).toMatchFileSnapshot(file)
  })
})
