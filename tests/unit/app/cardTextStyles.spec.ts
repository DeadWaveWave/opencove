// @vitest-environment node

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

const STYLES = resolve(__dirname, '../../../src/app/renderer/styles')
// What wraps, or is cut at whole lines. A single row in a tall enough box needs no such care.
const SHEETS = [
  'workspace-cards.css',
  'workspace-cards-session.css',
  'workspace-cards-papers.css',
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
})
