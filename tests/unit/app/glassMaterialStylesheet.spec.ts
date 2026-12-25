// @vitest-environment node

import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

const STYLES = resolve(__dirname, '../../../src/app/renderer/styles')
const WINDOW_FRAMES = [
  'terminal-node',
  'cove-canvas-node-window',
  'task-node',
  'role-node',
  'note-node',
  'document-node',
  'folder-node',
  'website-node',
]

function rulesOf(file: string): Rule[] {
  const rules: Rule[] = []
  postcss.parse(readFileSync(resolve(STYLES, file), 'utf8')).walkRules(rule => {
    rules.push(rule)
  })
  return rules
}

function declarationsOf(rule: Rule): Record<string, string> {
  return Object.fromEntries(
    rule.nodes.flatMap(node => (node.type === 'decl' ? [[node.prop, node.value]] : [])),
  )
}

const compact = (value: string) => value.replace(/\s+/g, ' ').trim()

describe('glass material', () => {
  it('positions every window frame, so its veil and flag follow the frame and not the canvas node', () => {
    const files = readdirSync(STYLES).filter(name => name.endsWith('.css'))
    const positioned = new Set<string>()
    for (const file of files) {
      for (const rule of rulesOf(file)) {
        if (declarationsOf(rule)['position'] === 'relative') {
          rule.selectors.forEach(part => positioned.add(part.trim()))
        }
      }
    }
    expect(WINDOW_FRAMES.filter(frame => !positioned.has(`.${frame}`))).toEqual([])
  })

  it('keeps the chrome over the wall one calm surface, its glass tint mostly the opaque panel', () => {
    const chrome = rulesOf('app-shell-wall.css').find(rule =>
      rule.selector.includes(':is(.app-header, .workspace-sidebar)'),
    )
    expect(chrome).toBeDefined()
    expect(compact(declarationsOf(chrome!)['background'] ?? '')).toBe(
      'color-mix(in srgb, var(--cove-surface) 40%, var(--cove-panel))',
    )
  })

  it('leaves the window light and the grain off until a generated family and the startup draw', () => {
    const root = rulesOf('base.css').find(rule => rule.selector === ':root')
    expect(root).toBeDefined()
    expect(declarationsOf(root!)).toMatchObject({
      '--cove-node-background-image': 'none',
      // bootstrap/installGlassGrain.ts sets these inline on the root, over these defaults.
      '--cove-glass-grain-dark': 'none',
      '--cove-glass-grain-light': 'none',
    })
  })

  it('tiles each acrylic grain at its own size, as window glass tiles the glass grain', () => {
    const acrylic = rulesOf('ui-surface.css').find(
      rule => rule.selector === ".cove-surface[data-material='acrylic']",
    )
    expect(acrylic).toBeDefined()
    // The default noise is a 160px SVG and generated families swap in the 180px glass grain: a
    // fixed tile size would stretch one of them.
    expect(compact(declarationsOf(acrylic!)['background'] ?? '')).toBe(
      'var(--cove-acrylic-grain), var(--cove-acrylic-surface)',
    )
  })
})
