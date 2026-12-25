// @vitest-environment node

import { readFileSync } from 'node:fs'
import { globSync } from 'node:fs'
import path from 'node:path'
import postcss from 'postcss'
import selectorParser, { type Pseudo, type Selector } from 'postcss-selector-parser'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '../../..')
const FILES = globSync('src/**/*.css', { cwd: ROOT })

/** Elements that hold the whole canvas: a look down from them is a look at every window. */
const HOLDERS = /^(:root|html|body|\.app-shell|\.workspace-main)$/u

interface HasUse {
  where: string
  /** The compound the `:has()` belongs to. */
  subject: string
  /** What follows that compound, or an empty string when the rule styles the subject itself. */
  target: string
  argument: string
}

const isHas = (node: Pseudo): boolean => node.value === ':has'

function hasUses(selector: Selector, where: string): HasUse[] {
  const uses: HasUse[] = []
  selector.walkPseudos(pseudo => {
    if (!isHas(pseudo)) {
      return
    }
    // The `:has()` may sit inside `:not()` or `:is()`: its compound is the one at the top level.
    let node: selectorParser.Node = pseudo
    while (node.parent && node.parent !== selector) {
      node = node.parent as selectorParser.Node
    }
    const nodes = selector.nodes
    const at = nodes.indexOf(node as never)
    const isCombinator = (item: selectorParser.Node): boolean => item.type === 'combinator'
    const start = nodes.slice(0, at).findLastIndex(isCombinator) + 1
    const next = nodes.slice(at).findIndex(isCombinator)
    uses.push({
      where,
      subject: nodes.slice(start, at).map(String).join('').trim(),
      target:
        next < 0
          ? ''
          : nodes
              .slice(at + next)
              .map(String)
              .join('')
              .trim(),
      argument: pseudo.nodes.map(String).join(',').trim(),
    })
  })
  return uses
}

const uses = FILES.flatMap(file => {
  const found: HasUse[] = []
  postcss.parse(readFileSync(path.join(ROOT, file), 'utf8')).walkRules(rule => {
    if (!rule.selector.includes(':has(')) {
      return
    }
    selectorParser(list => {
      list.each(selector => {
        found.push(
          ...hasUses(selector, `${file}: ${String(selector).trim().replace(/\s+/gu, ' ')}`),
        )
      })
    }).processSync(rule.selector)
  })
  return found
})

/** The last compound of a selector names an element: by class, id, attribute or tag. */
function namesItsTarget(target: string): boolean {
  let named = false
  selectorParser(list => {
    const nodes = list.first.nodes
    const last = nodes.slice(nodes.findLastIndex(item => item.type === 'combinator') + 1)
    named = last.some(
      item =>
        item.type === 'class' ||
        item.type === 'id' ||
        item.type === 'attribute' ||
        item.type === 'tag' ||
        (item.type === 'pseudo' &&
          (item.value === ':is' || item.value === ':where') &&
          item.nodes.every(option =>
            option.nodes.some(part => ['class', 'id', 'attribute', 'tag'].includes(part.type)),
          )),
    )
  }).processSync(target)
  return named
}

describe('the cost of :has()', () => {
  it('reads the rules it guards', () => {
    expect(uses.length).toBeGreaterThan(20)
  })

  it('names what a :has() rule styles further in', () => {
    expect(
      uses.filter(use => use.target !== '' && !namesItsTarget(use.target)).map(use => use.where),
    ).toEqual([])
  })

  it('never looks down from an element that holds the canvas', () => {
    expect(uses.filter(use => HOLDERS.test(use.subject)).map(use => use.where)).toEqual([])
  })
})
