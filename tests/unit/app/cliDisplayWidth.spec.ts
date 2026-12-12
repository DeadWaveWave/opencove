// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  displayWidth,
  padEndDisplay,
  truncateDisplay,
} from '../../../src/app/cli/core/displayWidth'
import { render } from '../../../src/app/cli/core/render'

describe('displayWidth', () => {
  it.each([
    ['Review', 6],
    ['设计评审', 8],
    ['レビュー', 8],
    ['ひらがな', 8],
    ['검토', 4],
    ['ＡＢ', 4],
    ['、。', 4],
    ['👍🏽', 2],
    ['👩‍💻', 2],
    ['é', 1],
    ['☺️', 2],
    ['a‍b', 2],
    ['Review 设计', 11],
    ['', 0],
  ])('%j is %i columns', (text, width) => {
    expect(displayWidth(text)).toBe(width)
  })
})

describe('padEndDisplay', () => {
  it('pads to the display width, not the string length', () => {
    expect(padEndDisplay('设计', 6)).toBe('设计  ')
    expect(padEndDisplay('Review', 8)).toBe('Review  ')
    expect(padEndDisplay('Review', 3)).toBe('Review')
  })
})

describe('truncateDisplay', () => {
  it('keeps text that fits', () => {
    expect(truncateDisplay('设计评审', 8)).toBe('设计评审')
  })

  it('cuts by columns and the ellipsis fits the width', () => {
    const cut = truncateDisplay('设计评审会议', 7)
    expect(cut).toBe('设计评…')
    expect(displayWidth(cut)).toBeLessThanOrEqual(7)
    expect(truncateDisplay('Progress report', 8)).toBe('Progres…')
  })

  it('never cuts inside a surrogate pair, a ZWJ sequence or before a combining mark', () => {
    const emoji = truncateDisplay('ab👩‍💻👍🏽cd', 5)
    expect(emoji).toBe('ab👩‍💻…')
    expect(emoji).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u)
    expect(truncateDisplay('café latte', 5)).toBe('café…')
    expect(truncateDisplay('abcdéf', 5)).toBe('abcd…')
  })
})

describe('-o table', () => {
  it('aligns the columns after a wide title', () => {
    const out = render(
      {
        items: [
          { title: '设计评审', id: 'node-123' },
          { title: 'Review', id: 'node-456' },
        ],
      },
      { output: 'table' },
      { listKey: 'items', columns: ['title', 'id'] },
    )
    expect(out).toBe(['TITLE     ID', '设计评审  node-123', 'Review    node-456', ''].join('\n'))
  })
})
