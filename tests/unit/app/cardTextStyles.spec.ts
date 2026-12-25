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
  'workspace-far-blocks.css',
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

  it('names a window seen from far away only where two whole lines fit over its state', () => {
    const css = readFileSync(resolve(STYLES, 'workspace-far-blocks.css'), 'utf8')
    const px = (pattern: RegExp) => Number(pattern.exec(css)?.[1])
    const foot = px(/--canvas-block-foot: (\d+)px/)
    const line = px(/--canvas-block-line: calc\((\d+)px/)
    const [, base, em] = /\(width < \d+px\) or \(height < calc\((\d+)px \+ ([\d.]+)em\)\)/.exec(
      css,
    )!
    for (const scale of [14, 16, 18, 24].map(size => size / 16)) {
      // The condition's em is the type of its container: 12px at the usual size.
      expect(Number(base) + Number(em) * 12 * scale).toBeGreaterThanOrEqual(foot + 2 * line * scale)
    }
  })

  it('lights an agent the same on the floor plan of its Space and in no Space', () => {
    const lit = new Set<string>()
    postcss
      .parse(readFileSync(resolve(STYLES, 'workspace-far-blocks.css'), 'utf8'))
      .walkDecls('--canvas-block-fill', decl => {
        lit.add((decl.parent as Rule).selector.replaceAll(/\s+/g, ' '))
      })
    for (const state of ['working', 'waiting', 'failed', 'finished']) {
      expect([...lit]).toContain(
        `.canvas-space-card__agent[data-state='${state}'], ` +
          `.workspace-canvas[data-cove-window-lod='space'] .workspace-far-tile[data-glance-state='${state}']`,
      )
    }
  })
})
