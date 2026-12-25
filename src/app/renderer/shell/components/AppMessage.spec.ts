// @vitest-environment node

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

const read = (name: string): string =>
  readFileSync(resolve(__dirname, '../../styles', name), 'utf8')

it('draws a message over the cards of waiting agents and over dialogs', () => {
  const levels = new Map(
    [...read('base.css').matchAll(/(--cove-z-[\w-]+): (\d+);/g)].map(
      ([, layer, level]) => [layer, Number(level)] as const,
    ),
  )
  const [, layer = ''] = /z-index: var\((--cove-z-[\w-]+)\)/.exec(read('app-message.css')) ?? []
  const level = levels.get(layer) ?? 0

  expect(level).toBeGreaterThan(levels.get('--cove-z-popover') ?? Infinity)
  expect(level).toBeGreaterThan(levels.get('--cove-z-dialog-nested') ?? Infinity)
})
