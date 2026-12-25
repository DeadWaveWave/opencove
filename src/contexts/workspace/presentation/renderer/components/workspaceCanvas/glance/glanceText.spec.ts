import { describe, expect, it } from 'vitest'
import {
  countCells,
  formatClock,
  longestWordCells,
  readCodeLines,
  readGlanceLines,
} from './glanceText'

describe('text of a card', () => {
  it('reads Markdown as what it says, without its markers', () => {
    expect(
      readGlanceLines(
        [
          '---',
          'tags: [a]',
          '---',
          '# Camera **feel** #',
          '',
          'We pick the *spring*, see [the bench](https://example.com) and `settle()`.',
          '- [x] measure',
          '2) ship',
          '> quoted',
          '***',
          '```ts',
          'const a = b * c * d',
          '```',
        ].join('\n'),
      ),
    ).toEqual([
      { kind: 'heading', text: 'Camera feel' },
      { kind: 'text', text: 'We pick the spring, see the bench and settle().' },
      { kind: 'item', text: 'measure' },
      { kind: 'item', text: 'ship' },
      { kind: 'text', text: 'quoted' },
      { kind: 'code', text: 'const a = b * c * d' },
    ])
  })

  it('leaves ordinary text alone', () => {
    for (const text of ['2 * 3 * 4 = 24', 'snake_case_name', '#42 is open', '中文，**没有', '-1']) {
      expect(readGlanceLines(text)).toEqual([{ kind: 'text', text }])
    }
    expect(readGlanceLines('')).toEqual([])
    expect(readGlanceLines('---\nnever closed')).toEqual([{ kind: 'text', text: 'never closed' }])
  })

  it('keeps what stands in code, and what only looks like a tag', () => {
    const read = (text: string) => readGlanceLines(text).map(line => line.text)
    expect(read('Adds `Map<string, Node>` to **`__init__.py`**, `a * b * c` too')).toEqual([
      'Adds Map<string, Node> to __init__.py, a * b * c too',
    ])
    expect(read('Matches `**/*.ts` and `**/*.tsx`')).toEqual(['Matches **/*.ts and **/*.tsx'])
    for (const text of ['git switch <branch>', 'if (a<b && c>d) run', '<task>']) {
      expect(read(text)).toEqual([text])
    }
    expect(read('<p align="center"><b>Hello</b><br/> you</p>')).toEqual(['Hello you'])
  })

  it('keeps the line breaks of a note and joins the wrapped lines of a file', () => {
    const text = 'one\ntwo\n\nthree'
    expect(readGlanceLines(text).map(line => line.text)).toEqual(['one', 'two', 'three'])
    expect(readGlanceLines(text, { joinWrapped: true }).map(line => line.text)).toEqual([
      'one two',
      'three',
    ])
  })

  it('reads no more than a card can hold', () => {
    const lines = readGlanceLines(`${'x'.repeat(5000)}\n`.repeat(200))
    expect(lines).toHaveLength(28)
    expect(lines[0]?.text).toHaveLength(400)
    expect(readCodeLines('a\n\n  b\n'.repeat(100))).toHaveLength(28)
    expect(readCodeLines('a\n\n  b')).toEqual([
      { kind: 'code', text: 'a' },
      { kind: 'code', text: '  b' },
    ])
  })
})

describe('elapsed time', () => {
  it('counts like a clock', () => {
    expect([-5, 0, 72_400, 3_723_000].map(formatClock)).toEqual(['0:00', '0:00', '1:12', '1:02:03'])
  })
})

describe('room for a text', () => {
  it('counts a wide character twice', () => {
    expect(['pnpm dev', '矢量导出', 'A 组', '🚀', ''].map(countCells)).toEqual([8, 8, 4, 2, 0])
  })

  it('finds the widest part that no line may break', () => {
    expect(
      ['Fix the flicker', '更新日志', '导出 export.md', '修复restart后', '', '  '].map(
        longestWordCells,
      ),
    ).toEqual([7, 2, 9, 7, 0, 0])
  })
})
