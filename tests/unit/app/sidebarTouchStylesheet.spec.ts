// @vitest-environment node

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type AtRule, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

const rules: Rule[] = []
postcss
  .parse(
    readFileSync(
      resolve(__dirname, '../../../src/app/renderer/styles/workspace-sidebar.css'),
      'utf8',
    ),
  )
  .walkRules(rule => {
    rules.push(rule)
  })

/** How strong a selector is. The file names no ids or elements, so classes and states decide. */
function strength(selector: string): number {
  let total = 0
  let rest = selector
  for (;;) {
    const group = /:(?:is|has|not)\(/.exec(rest)
    if (!group) {
      return total + (rest.match(/\[[^\]]*\]|::?[\w-]+(?:\([^)]*\))?|\.[\w-]+/g)?.length ?? 0)
    }
    let end = group.index + group[0].length
    const parts = ['']
    for (let depth = 1; depth > 0; end += 1) {
      const char = rest[end]!
      depth += char === '(' ? 1 : char === ')' ? -1 : 0
      if (char === ',' && depth === 1) {
        parts.push('')
      } else if (depth > 0) {
        parts[parts.length - 1] += char
      }
    }
    total += Math.max(...parts.map(strength))
    rest = rest.slice(0, group.index) + rest.slice(end)
  }
}

function valueIn(rule: Rule, prop: string): string | undefined {
  let value: string | undefined
  rule.walkDecls(prop, decl => {
    value = decl.value
  })
  return value
}

/** The rule that decides `prop` for `part` while a row in this sidebar is hovered or focused. */
function winner(part: string, prop: string, where: 'drawer' | 'finger'): string | undefined {
  const applies = (rule: Rule): boolean => {
    const media = rule.parent?.type === 'atrule' ? (rule.parent as AtRule).params : null
    return (
      new RegExp(`${part}$`).test(rule.selector) &&
      (media === null || (where === 'finger' && media === '(hover: none)')) &&
      !rule.selector.includes(
        where === 'drawer' ? '.workspace-sidebar--docked' : '.workspace-sidebar--mobile',
      )
    )
  }
  return rules
    .filter(rule => applies(rule) && valueIn(rule, prop) !== undefined)
    .map(rule => ({ value: valueIn(rule, prop), strength: strength(rule.selector) }))
    .reduce<{ value?: string; strength: number }>(
      (best, next) => (next.strength >= best.strength ? next : best),
      { strength: -1 },
    ).value
}

describe('the sidebar where nothing can hover', () => {
  it.each(['drawer', 'finger'] as const)("keeps a row's mark and whole name: %s", where => {
    expect(winner('workspace-sidebar__rest', 'opacity', where)).toBe('1')
    expect(winner('workspace-sidebar__select', 'mask-image', where)).toBe('none')
  })

  it.each(['drawer', 'finger'] as const)("shows the project's own actions: %s", where => {
    expect(winner('project-header > .workspace-sidebar__action', 'opacity', where)).toBe('1')
  })
})
