// @vitest-environment node

import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type AtRule, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

const STYLES = resolve(__dirname, '../../../src/app/renderer/styles')

function rulesOf(file: string): Rule[] {
  const rules: Rule[] = []
  postcss.parse(readFileSync(resolve(STYLES, file), 'utf8')).walkRules(rule => {
    rules.push(rule)
  })
  return rules
}

function isForced(rule: Rule): boolean {
  const parent = rule.parent as AtRule
  return parent.type === 'atrule' && parent.params === '(forced-colors: active)'
}

function value(rule: Rule, prop: string): string | null {
  const found = rule.nodes.find(node => node.type === 'decl' && node.prop === prop)
  return found?.type === 'decl' ? found.value : null
}

/** The classes of the element a selector draws. */
function subject(selector: string): string[] {
  const own = selector
    .replace(/:has\([^)]*\)/g, '')
    .split(/\s+(?![^(]*\))/)
    .at(-1)!
  return [...own.matchAll(/\.([\w-]+)/g)].map(match => match[1]!)
}

/** The system then blanks fills, drops shadows and gives ink to what was transparent. */
describe('when the system picks the colours', () => {
  it('keeps the working marks, whose fill is all there is to see', () => {
    const marks: string[] = []
    const kept: string[] = []
    for (const file of readdirSync(STYLES).filter(name => name.endsWith('.css'))) {
      for (const rule of rulesOf(file).filter(({ selector }) => selector.endsWith('> i'))) {
        const owners = [...rule.selector.matchAll(/\.([\w-]+)/g)].map(match => match[1]!)
        if (isForced(rule)) {
          expect(value(rule, 'background')).toBe('CanvasText')
          kept.push(...owners)
        } else if (value(rule, 'width') === '3px') {
          // Three 3px dots with no word beside them.
          marks.push(...owners)
        }
      }
    }
    expect(marks.length).toBeGreaterThan(0)
    expect(marks.sort()).toEqual(kept.sort())
  })

  it.each([
    ['ui-controls.css', '.cove-toggle__thumb', 'background', 'CanvasText'],
    ['ui-controls.css', ':not(:checked)', 'visibility', 'hidden'],
    [
      'ui-controls.css',
      '.cove-toggle__input, .cove-checkbox__input',
      'outline',
      '2px solid Highlight',
    ],
    ['ui-segmented.css', "[data-state='on']", 'background', 'Highlight'],
    ['ui-segmented.css', ':focus-visible', 'outline-offset', '0'],
    ['ui-toggle-tile.css', "[data-state='on']", 'background', 'Highlight'],
    ['node-collapse-card.css', ':focus-visible', 'outline', '2px solid Highlight'],
  ])('%s still tells %s apart', (file, part, prop, expected) => {
    const rule = rulesOf(file).find(each => isForced(each) && each.selector.includes(part))
    expect(rule && value(rule, prop)).toBe(expected)
  })

  it('takes the focus ring of every control from the system', () => {
    const ringed = new Set<string>()
    const ownColours: string[] = []
    for (const file of readdirSync(STYLES).filter(name => name.endsWith('.css'))) {
      for (const rule of rulesOf(file)) {
        const classes = rule.selectors.flatMap(subject)
        if (value(rule, 'forced-color-adjust') === 'none') {
          ownColours.push(...classes)
        }
        if (rule.selector.includes(':focus') && /solid/.test(value(rule, 'outline') ?? '')) {
          classes.forEach(name => ringed.add(name))
        }
      }
    }
    expect(ownColours.length).toBeGreaterThan(0)
    // What keeps its own colours keeps its own ring too, on a fill the system chose.
    expect(ownColours.filter(name => ringed.has(name))).toEqual([])
  })
})
