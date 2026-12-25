// @vitest-environment node

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss from 'postcss'
import { describe, expect, it } from 'vitest'

function shrinkFactor(file: string, selector: string): number {
  let factor = Number.NaN
  postcss
    .parse(readFileSync(resolve(__dirname, '../../../src/app/renderer/styles', file), 'utf8'))
    .walkRules(rule => {
      if (rule.selector !== selector) {
        return
      }
      rule.walkDecls(/^flex(-shrink)?$/, decl => {
        factor = Number(decl.prop === 'flex' ? decl.value.split(' ')[1] : decl.value)
      })
    })
  return factor
}

describe('a name whose detail gives way first', () => {
  it.each([
    ['a project and its branch', 'workspace-sidebar.css', '.workspace-sidebar__project-branch'],
    [
      'a Space and its branch',
      'workspace-sidebar.css',
      '.workspace-space-item .workspace-sidebar__rest',
    ],
    ['a row of the command center', 'command-center.css', '.command-center__item-subtitle'],
  ])('is not cut while the detail can still shrink: %s', (_what, file, detail) => {
    // Both shrink by factor times width. An ellipsis comes as soon as the name lacks one layout unit.
    const name = 170
    const detailWidth = 270
    const missing = 230
    const lost = (missing * name) / (name + detailWidth * shrinkFactor(file, detail))
    expect(lost).toBeLessThan(1 / 64)
  })
})
