import { describe, expect, it } from 'vitest'
import { resolveNodeInitialTerminalPtyGeometry } from '../../../src/contexts/workspace/domain/terminalPtyGeometry'

describe('resolveNodeInitialTerminalPtyGeometry (#905)', () => {
  it('keeps the committed geometry even when the frame would estimate differently', () => {
    expect(
      resolveNodeInitialTerminalPtyGeometry({
        width: 900,
        height: 900,
        terminalGeometry: { cols: 64, rows: 44 },
        terminalFontSize: 13,
      }),
    ).toEqual({ cols: 64, rows: 44 })
  })

  it('estimates from the frame and font size when nothing was committed', () => {
    expect(
      resolveNodeInitialTerminalPtyGeometry({
        width: 520,
        height: 720,
        terminalGeometry: null,
        terminalFontSize: 13,
      }),
    ).toEqual({ cols: 63, rows: 44 })
  })

  it('applies a minimum frame only when the caller passes one', () => {
    const frame = { width: 100, height: 100, terminalGeometry: null, terminalFontSize: 13 }
    // The agent minimum is 400 x 520: (400 - 26) / 7.8 = 47.9 and (520 - 50) / 14.95 = 31.4.
    expect(
      resolveNodeInitialTerminalPtyGeometry({
        ...frame,
        minSize: { width: 400, height: 520 },
      }),
    ).toEqual({
      cols: 47,
      rows: 31,
    })
    // A terminal node has no minimum here: its small frame is estimated as it is.
    expect(resolveNodeInitialTerminalPtyGeometry(frame)).toEqual({
      cols: 9,
      rows: 3,
    })
  })

  it('falls back to 80 x 24 only for a non-finite frame', () => {
    expect(
      resolveNodeInitialTerminalPtyGeometry({
        width: Number.NaN,
        height: Number.NaN,
        terminalGeometry: null,
        terminalFontSize: 13,
      }),
    ).toEqual({ cols: 80, rows: 24 })
  })
})
