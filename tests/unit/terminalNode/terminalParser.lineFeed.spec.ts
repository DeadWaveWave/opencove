// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import {
  createRendererTerminal,
  mirrorAfter,
  readCell,
  writeAndWait,
} from '../../support/terminalParserHarness'

const GRID = { cols: 40, rows: 6 }
// A partial repaint as ConPTY or a raw-mode program sends it: absolute move, one cell, then a bare
// line feed meaning "one row down, same column".
const PARTIAL_REPAINT =
  '\x1b[2J\x1b[Hline-one-........................\r\nline-two-........................' +
  '\x1b[1;21HA\nB'

const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
})

async function openMirror(data: string): Promise<Terminal> {
  const { session, terminal } = await mirrorAfter(data, GRID)
  disposers.push(() => session.dispose())
  return terminal
}

async function openRenderer(data: string): Promise<Terminal> {
  const { terminal, dispose } = createRendererTerminal(GRID)
  disposers.push(dispose)
  await writeAndWait(terminal, data)
  return terminal
}

describe.each([
  ['main-process mirror', openMirror],
  ['renderer terminal', openRenderer],
])('a bare line feed in PTY output (%s)', (_name, open) => {
  it('moves one row down and keeps the column', async () => {
    const terminal = await open(PARTIAL_REPAINT)

    expect(readCell(terminal, 1, 21)).toBe('A')
    expect(readCell(terminal, 2, 22)).toBe('B')
    expect(terminal.buffer.active.cursorX).toBe(22)
    expect(terminal.buffer.active.cursorY).toBe(1)
  })

  it('leaves the cell at column 1 of the next row untouched', async () => {
    const terminal = await open(PARTIAL_REPAINT)

    expect(readCell(terminal, 2, 1)).toBe('l')
    expect(terminal.buffer.active.getLine(1)?.translateToString(true).startsWith('line-two-')).toBe(
      true,
    )
  })
})
