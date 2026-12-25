import { describe, expect, it } from 'vitest'
import {
  drawPageTexture,
  drawScreenTexture,
  dropSilentEnd,
  readScreenTone,
  type ScreenTone,
} from './screenTexture'

describe('texture of a screen', () => {
  it('draws every word as a bar in its own place', () => {
    expect(drawScreenTexture(['ls  src', '', '  矢量 ok.ts'])).toEqual({
      columns: 12,
      rows: 3,
      strokes: [{ tone: 'text', age: 0, d: 'M0 0.5h2M4 0.5h3M2 2.5h4M7 2.5h5' }],
    })
  })

  it('lets a line fade in two steps as newer ones follow it', () => {
    const { strokes } = drawScreenTexture(Array.from({ length: 10 }, () => 'a'))
    expect(strokes.map(({ age, d }) => [age, d.split('M').length - 1])).toEqual([
      [2, 2],
      [1, 5],
      [0, 3],
    ])
  })

  it('gives every row of a full-screen program the same age', () => {
    const { strokes } = drawScreenTexture(
      Array.from({ length: 10 }, () => 'a'),
      { isFullScreen: true },
    )
    expect(strokes).toHaveLength(1)
  })

  it('needs no more than a path for each tone and age, however much was printed', () => {
    const lines = Array.from({ length: 400 }, (_, i) => ['ok 1', 'plain text', '1 failed'][i % 3])
    expect(drawScreenTexture(lines).strokes.length).toBeLessThanOrEqual(9)
  })

  it('stops where no card reaches', () => {
    const { columns, strokes } = drawScreenTexture([`${'x'.repeat(500)} y`])
    expect(columns).toBe(120)
    expect(strokes[0]?.d).toBe('M0 0.5h120')
  })

  it('is empty without a line', () => {
    expect(drawScreenTexture([])).toEqual({ columns: 1, rows: 0, strokes: [] })
  })
})

describe('what a line reports', () => {
  const cases: Record<ScreenTone, string[]> = {
    pass: ['✓ 19 passed (141ms)', 'build ok', '0 failed', 'found no errors', '0 vulnerabilities'],
    fail: [
      'Command failed with exit code 2.',
      '✗ keeps the camera',
      'Error: x is not a function',
      '3 passed, 1 failed',
      ' ELIFECYCLE  Command failed',
    ],
    text: ['Edited src/error.ts +4 -0', 'pnpm test --fail-fast', 'heap 212 MB', 'tokens', ''],
  }
  for (const [tone, lines] of Object.entries(cases)) {
    it.each(lines)(`reads "%s" as ${tone}`, line => {
      expect(readScreenTone(line)).toBe(tone)
    })
  }
})

describe('texture of a page', () => {
  it('sets a heading apart and wraps a paragraph at the width of a page', () => {
    const { rows, strokes } = drawPageTexture([
      { kind: 'text', text: 'word '.repeat(12) },
      { kind: 'heading', text: 'Next' },
      { kind: 'item', text: 'one' },
      { kind: 'code', text: '  a()' },
    ])
    // Two lines of the paragraph, a blank one, the heading, the item and the code.
    expect(rows).toBe(6)
    expect(strokes.find(stroke => stroke.age === 0)?.d).toBe('M0 3.5h4')
    expect(strokes.find(stroke => stroke.age === 1)?.d).toMatch(/M0 4\.5h1M2 4\.5h3M2 5\.5h3$/)
  })

  it('ends a bar at the punctuation of a text without spaces', () => {
    expect(drawPageTexture([{ kind: 'text', text: '收集，展平，写出。' }]).strokes[0]?.d).toBe(
      'M0 0.5h4M5 0.5h4M10 0.5h4',
    )
  })
})

describe('the end of a screen', () => {
  it('is its newest line that says something', () => {
    expect(dropSilentEnd(['build', 'done', '─────', '  %'])).toEqual(['build', 'done'])
    expect(dropSilentEnd(['───'])).toEqual([])
    const lines = ['build', '完成了']
    expect(dropSilentEnd(lines)).toBe(lines)
  })
})
