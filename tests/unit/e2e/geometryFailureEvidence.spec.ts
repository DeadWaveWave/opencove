import { describe, expect, it } from 'vitest'
import {
  GEOMETRY_EVIDENCE_PREFIX,
  RESIZE_LOG_LIMIT,
  buildGeometryEvidenceLine,
  selectResizeLogLines,
} from '../../e2e/geometry-failure-evidence'

const record = {
  reason: 'fit',
  cols: 80,
  rows: 24,
  outcome: { kind: 'result', status: 'stale' },
  sinceDomainStartMs: 1234,
}

function parse(line: string): Record<string, unknown> {
  expect(line.startsWith(GEOMETRY_EVIDENCE_PREFIX)).toBe(true)
  expect(line).not.toContain('\n')
  return JSON.parse(line.slice(GEOMETRY_EVIDENCE_PREFIX.length)) as Record<string, unknown>
}

describe('selectResizeLogLines', () => {
  it('keeps only resize lines, in order, without the surrounding output', () => {
    const text = [
      'Electron pid=1',
      '[stderr]',
      '[opencove-pty-resize] {"a":1}',
      'noise',
      '  [opencove-pty-resize] {"a":2}\r',
    ].join('\n')
    expect(selectResizeLogLines(text)).toEqual([
      '[opencove-pty-resize] {"a":1}',
      '[opencove-pty-resize] {"a":2}',
    ])
  })

  it('caps to the last N lines', () => {
    const text = Array.from(
      { length: RESIZE_LOG_LIMIT + 5 },
      (_, i) => `[opencove-pty-resize] ${i}`,
    )
    const lines = selectResizeLogLines(text.join('\n'))
    expect(lines).toHaveLength(RESIZE_LOG_LIMIT)
    expect(lines.at(-1)).toBe(`[opencove-pty-resize] ${RESIZE_LOG_LIMIT + 4}`)
    expect(lines[0]).toBe('[opencove-pty-resize] 5')
  })
})

describe('buildGeometryEvidenceLine', () => {
  it('says plainly that no commit failed, without resize lines', () => {
    const line = buildGeometryEvidenceLine({
      history: { failures: [], notice: [] },
      mainOutput: '[opencove-pty-resize] {"a":1}',
    })
    expect(parse(line)).toEqual({ failed: false, failures: [], notice: [], resizeLines: [] })
  })

  it('carries every failure, the notice timeline and the capped resize lines', () => {
    const history = {
      failures: [
        { atMs: 10, record },
        { atMs: 90, record: { ...record, reason: 'resize', sinceDomainStartMs: 2000 } },
      ],
      notice: [
        { atMs: 12, text: 'Terminal size could not be confirmed' },
        { atMs: 95, text: null },
      ],
    }
    const parsed = parse(
      buildGeometryEvidenceLine({
        history,
        mainOutput: '[opencove-pty-resize] {"a":1}\nnoise',
      }),
    )
    expect(parsed).toEqual({
      failed: true,
      failures: history.failures,
      notice: history.notice,
      resizeLines: ['[opencove-pty-resize] {"a":1}'],
    })
  })

  it('reports an observer that never ran instead of claiming success', () => {
    expect(parse(buildGeometryEvidenceLine({ history: null, mainOutput: '' }))).toEqual({
      failed: null,
      failures: [],
      notice: [],
      resizeLines: [],
    })
  })
})
