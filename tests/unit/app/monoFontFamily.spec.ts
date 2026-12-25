// @vitest-environment node

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss from 'postcss'
import { describe, expect, it } from 'vitest'
import { DEFAULT_TERMINAL_FONT_FAMILY } from '../../../src/shared/terminal/displayDefaults'

const families = (list: string): string[] =>
  list.split(',').map(family => family.trim().replace(/^['"]|['"]$/g, ''))

function declared(file: string, property: string): string[] {
  const lists: string[] = []
  postcss
    .parse(readFileSync(resolve(__dirname, '../../../src/app/renderer/styles', file), 'utf8'))
    .walkDecls(property, decl => {
      lists.push(decl.value)
    })
  expect(lists).toHaveLength(1)
  return families(lists[0]!)
}

describe('monospace typefaces', () => {
  it('shows a terminal on its card in the typeface of its window', () => {
    expect(declared('workspace-glance-view.css', '--glance-terminal-font')).toEqual(
      families(DEFAULT_TERMINAL_FONT_FAMILY),
    )
  })

  it('names a face of every system for the interface', () => {
    // The generic name alone is Courier New in Electron.
    expect(declared('base.css', '--cove-font-mono')).toEqual(
      expect.arrayContaining(['ui-monospace', 'Menlo', 'Consolas', 'Liberation Mono']),
    )
  })
})
