import { describe, expect, it } from 'vitest'
import { dropSilentEnd, readScreenTone, type ScreenTone } from './screenTone'

describe('what a line reports', () => {
  const cases: Record<ScreenTone, string[]> = {
    pass: [
      '✓ 19 passed (141ms)',
      'build ok',
      '0 failed',
      '✔ 12 passed  ✖ 0 failed',
      'found no errors',
      '0 vulnerabilities',
    ],
    fail: [
      'Command failed with exit code 2.',
      '✗ keeps the camera',
      '✗ no errors in an empty file',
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

describe('the end of a screen', () => {
  it('is its newest line that says something', () => {
    expect(dropSilentEnd(['build', 'done', '─────', '  %'])).toEqual(['build', 'done'])
    expect(dropSilentEnd(['───'])).toEqual([])
    const lines = ['build', '完成了']
    expect(dropSilentEnd(lines)).toBe(lines)
  })
})
