import { expect, it } from 'vitest'
import { toCompactNodeData } from '../../../src/contexts/workspace/application/nodeControl/nodeDtos'

const note = (text: unknown) => toCompactNodeData({ kind: 'note', task: { text } })

it.each([
  ['\n\n  Progress: build green\nsecond line', 'Progress: build green'],
  ['   \n\t\n', ''],
  [undefined, ''],
  ['line\r\nnext', 'line'],
])('note summaries carry the first non-empty line (%j)', (text, preview) => {
  expect(note(text)).toEqual({
    kind: 'note',
    preview,
    chars: typeof text === 'string' ? text.length : 0,
  })
})

it('note previews stop at 80 characters with an ellipsis and never carry the text', () => {
  const long = 'word '.repeat(40_000)
  const summary = note(long)
  expect(summary.preview).toHaveLength(80)
  expect(summary.preview?.endsWith('…')).toBe(true)
  expect(summary.chars).toBe(long.length)
  expect(JSON.stringify(summary).length).toBeLessThan(140)
  expect(note('x'.repeat(80)).preview).toBe('x'.repeat(80))
})
