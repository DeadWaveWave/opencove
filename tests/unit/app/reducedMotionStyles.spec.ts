// @vitest-environment node

import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type AtRule, type Declaration, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

const STYLES = resolve(__dirname, '../../../src/app/renderer/styles')

/** The media queries a rule sits in, outermost last. */
function mediaOf(rule: Rule): string {
  const queries: string[] = []
  for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
    if (parent.type === 'atrule' && (parent as AtRule).name === 'media') {
      queries.push((parent as AtRule).params)
    }
  }
  return queries.join(' ')
}

/** What a rule draws: the last class of each selector, `a__dots` for `.a__dots > i`. */
function subjects(rule: Rule): string[] {
  return rule.selectors.map(
    selector => [...selector.matchAll(/\.([\w-]+)/g)].at(-1)?.[1] ?? selector,
  )
}

describe('reduced motion', () => {
  it('stops or slows every animation that would otherwise run for ever', () => {
    const endless = new Map<string, string>()
    const calmed = new Set<string>()
    for (const file of readdirSync(STYLES).filter(name => name.endsWith('.css'))) {
      postcss
        .parse(readFileSync(resolve(STYLES, file), 'utf8'))
        .walkDecls(/^animation(-duration)?$/, (declaration: Declaration) => {
          const rule = declaration.parent as Rule
          const media = mediaOf(rule)
          if (/prefers-reduced-motion:\s*reduce/.test(media)) {
            // A spinner that stands still looks like a hang, so that one only slows down.
            if (declaration.value === 'none' || declaration.prop === 'animation-duration') {
              subjects(rule).forEach(subject => calmed.add(subject))
            }
          } else if (
            /\binfinite\b/.test(declaration.value) &&
            !/prefers-reduced-motion:\s*no-preference/.test(media)
          ) {
            subjects(rule).forEach(subject => endless.set(subject, file))
          }
        })
    }
    expect(endless.size).toBeGreaterThan(0)
    expect([...endless].filter(([subject]) => !calmed.has(subject))).toEqual([])
  })
})
