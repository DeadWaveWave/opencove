import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getCollapsedNodeSize } from '@contexts/workspace/domain/collapsedNodeGeometry'

// The collapsed card is one size everywhere: the canvas projection, collision and placement in the
// renderer, and the Worker and CLI (spaceMoveLayout, spaceCreateNear, spacePathFit, pluginWindows).
// They all call `getCollapsedNodeSize()`; a second literal would let the card and its collision
// rectangle drift apart (the desktop icons had 112×96 and a separate 128px drag bound).
const SOURCE = 'src/contexts/workspace/domain/collapsedNodeGeometry.ts'
const { width, height } = getCollapsedNodeSize()
// `width: 252 … height: 80` in one object literal, or a `252px` / `80px` pair in one CSS rule.
const SIZE_PAIR = new RegExp(
  `width:\\s*${width}(px)?\\b[^}]{0,80}?height:\\s*${height}(px)?\\b|` +
    `height:\\s*${height}(px)?\\b[^}]{0,80}?width:\\s*${width}(px)?\\b`,
)

describe('collapsed card size has one source', () => {
  it('is defined only in the domain geometry module', () => {
    const files = execFileSync('git', ['ls-files', 'src'], { encoding: 'utf8' })
      .split('\n')
      .filter(file => /\.(ts|tsx|css)$/.test(file) && !/\.(spec|test)\.tsx?$/.test(file))
    const offenders = files.filter(
      file => file !== SOURCE && SIZE_PAIR.test(readFileSync(file, 'utf8')),
    )
    expect(offenders).toEqual([])
    expect(SIZE_PAIR.test(readFileSync(SOURCE, 'utf8'))).toBe(true)
  })
})
