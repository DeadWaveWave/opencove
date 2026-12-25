// @vitest-environment node

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

const STYLES = resolve(__dirname, '../../../src/app/renderer/styles')
// What wraps, or is cut at whole lines. A single row in a tall enough box needs no such care.
const SHEETS = [
  'workspace-glance-view.css',
  'workspace-space-cards.css',
  'session-reply.css',
  'note-node.css',
]

describe('text whose size follows the UI font size', () => {
  it.each(SHEETS)('gives every line the room its text grows to in %s', file => {
    const fixed: string[] = []
    postcss
      .parse(readFileSync(resolve(STYLES, file), 'utf8'))
      .walkDecls(/^(line-height|--[\w-]+-line)$/, decl => {
        if (/\dpx/.test(decl.value) && !decl.value.includes('var(--cove-ui-font-scale)')) {
          fixed.push(`${(decl.parent as Rule).selector} { ${decl.prop}: ${decl.value} }`)
        }
      })
    expect(fixed).toEqual([])
  })

  it('changes a Space card to its next smaller form before the last agent row is cut', () => {
    const css = readFileSync(resolve(STYLES, 'workspace-space-cards.css'), 'utf8')
    // The condition's em is the card's own font size.
    expect(css).toMatch(/\.canvas-space-card__face \{[^}]*font-size: var\(--cove-font-size-body\)/)
    const forms = css.split(/(?=@container canvas-space-card )/)
    const px = (form: number, pattern: RegExp) => Number(pattern.exec(forms[form]!)?.[1])
    const edges = (form: number) => px(form, /atan2\(\s*100cqh - (\d+)px/)
    const line = (form: number) => px(form, /--canvas-space-card-line: calc\((\d+)px/)
    const switchBelow = (form: number, scale: number) => {
      const [, least, base, em] = /\(height < max\((\d+)px, (\d+)px \+ ([\d.]+)em\)\)/.exec(
        forms[form]!,
      )!
      return Math.max(Number(least), Number(base) + Number(em) * 13 * scale)
    }
    for (const scale of [14, 16, 18, 24].map(size => size / 16)) {
      // One row under a name and a branch, then one row under the name alone.
      const full =
        edges(0) + (px(0, /--canvas-space-card-head: calc\((\d+)px/) + line(0)) * scale + 2
      const small = edges(1) + 2 * line(1) * scale + 2
      expect(switchBelow(1, scale)).toBeGreaterThanOrEqual(full)
      expect(switchBelow(2, scale)).toBeGreaterThanOrEqual(small)
      // The states alone: 8px drawings in the middle of the line under the name, between the edges.
      const [, base, em] = /\(height < calc\((\d+)px \+ ([\d.]+)em\)\)/.exec(forms[3]!)!
      const marks = 4 + 1.5 * line(1) * scale + 4 + 4
      expect(Number(base) + Number(em) * 13 * scale).toBeGreaterThanOrEqual(marks)
      // A Space without agents: its counts take the place of that row, and are there whole or not.
      const counts = px(1, /__rest \{\s*height: clamp\(\s*0px,\s*\(100cqh - (\d+)px - 2 \*/)
      expect(switchBelow(2, scale)).toBeGreaterThan(counts + 2 * line(1) * scale)
    }
  })

  it('leaves out what a small Space card holds only where its agents take the line', () => {
    const hidden: string[] = []
    postcss
      .parse(readFileSync(resolve(STYLES, 'workspace-space-cards.css'), 'utf8'))
      .walkDecls('display', decl => {
        const rule = decl.parent as Rule
        if (decl.value === 'none') {
          hidden.push(...rule.selectors.filter(selector => selector.endsWith('__rest')))
        }
      })
    expect(hidden).toEqual([
      '.canvas-space-card__agents:not(:empty) + .canvas-space-card__rest',
      // A card that is only its colour square.
      '.canvas-space-card__rest',
    ])
  })
})
