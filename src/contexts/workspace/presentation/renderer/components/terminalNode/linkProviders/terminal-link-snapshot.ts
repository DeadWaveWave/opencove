import type { TerminalLinkTargetInput } from '@contexts/terminal/application'
import { isTerminalHardWrapBoundary } from './hard-wrap-boundary'
import type { IBuffer, IBufferLine, IBufferRange, Terminal } from '@xterm/xterm'

export const MAX_TERMINAL_LINK_ROWS = 200
export const MAX_TERMINAL_LINK_CHARACTERS = 20_000

interface TerminalLinkRow {
  row: number
  startIndex: number
  text: string
  starts: number[]
  ends: number[]
}

export interface TerminalLinkSnapshot {
  text: string
  rows: TerminalLinkRow[]
  startRow: number
  endRow: number
  cols: number
  bufferType: IBuffer['type']
  fingerprint: string
  joinHardBreaks: boolean
  hardBreaks: number[]
}

export type TerminalLinkTarget =
  | { kind: 'url'; uri: string }
  | {
      kind: 'file'
      path: string
      fallback?: TerminalLinkTargetInput['fallback']
      line?: number
      column?: number
      lineEnd?: number
      columnEnd?: number
    }

export interface TerminalDetectedLink {
  text: string
  range: IBufferRange
  target: TerminalLinkTarget
  snapshot: TerminalLinkSnapshot
}

export interface TerminalLinkProviderOptions {
  onActivate?: (event: MouseEvent, link: TerminalDetectedLink) => void
}

function readRow(
  line: IBufferLine,
  row: number,
  startIndex: number,
  continuation: IBufferLine | undefined,
  charactersRead: number,
): TerminalLinkRow | null {
  let text = ''
  const starts: number[] = []
  const ends: number[] = []
  const length = continuation ? line.length : line.translateToString(true).length
  let lastContentOffset = 0
  for (let column = 0; column < line.length; column++) {
    const cell = line.getCell(column)
    if (!cell) {
      return null
    }
    const width = cell.getWidth()
    if (width === 0) {
      continue
    }
    const chars = cell.getChars()
    // A wide cell wraps before the final empty column; that placeholder is not a space.
    if (column === line.length - 1 && !chars && continuation?.getCell(0)?.getWidth() === 2) {
      continue
    }
    const value = chars || ' '
    if (charactersRead + text.length + value.length > MAX_TERMINAL_LINK_CHARACTERS) {
      return null
    }
    text += value
    for (let index = 0; index < value.length; index++) {
      starts.push(column + 1)
      ends.push(column + width)
    }
    if (chars) {
      lastContentOffset = text.length
    }
    if (!continuation && text.length >= length && column >= length) {
      break
    }
  }
  if (!continuation) {
    text = text.slice(0, lastContentOffset)
    starts.length = text.length
    ends.length = text.length
  }
  return { row, startIndex, text, starts, ends }
}

export function readTerminalLinkSnapshot(
  terminal: Terminal,
  bufferLineNumber: number,
  joinHardBreaks = false,
): TerminalLinkSnapshot | null {
  const buffer = terminal.buffer.active
  let start = bufferLineNumber - 1
  let end = start
  if (!buffer.getLine(start)) {
    return null
  }
  const continues = (row: number) =>
    buffer.getLine(row)?.isWrapped ||
    (joinHardBreaks &&
      isTerminalHardWrapBoundary(buffer.getLine(row - 1), buffer.getLine(row), terminal.cols))
  while (start > 0 && continues(start)) {
    if (end - start + 1 >= MAX_TERMINAL_LINK_ROWS) {
      return null
    }
    start--
  }
  while (continues(end + 1)) {
    if (end - start + 1 >= MAX_TERMINAL_LINK_ROWS) {
      return null
    }
    end++
  }
  if (terminal.cols > MAX_TERMINAL_LINK_CHARACTERS) {
    return null
  }

  let text = ''
  let charactersRead = 0
  const rows: TerminalLinkRow[] = []
  const hardBreaks: number[] = []
  const rowFingerprints: unknown[] = []
  for (let index = start; index <= end; index++) {
    const line = buffer.getLine(index)
    if (!line) {
      return null
    }
    const row = readRow(
      line,
      index + 1,
      text.length,
      buffer.getLine(index + 1)?.isWrapped ? buffer.getLine(index + 1) : undefined,
      charactersRead,
    )
    if (!row) {
      return null
    }
    charactersRead += row.text.length
    rowFingerprints.push([line.isWrapped, row.text, row.starts, row.ends])
    if (index > start && !line.isWrapped) {
      hardBreaks.push(text.length)
      const indentation = row.text.length - row.text.trimStart().length
      row.text = row.text.slice(indentation)
      row.starts = row.starts.slice(indentation)
      row.ends = row.ends.slice(indentation)
    }
    rows.push(row)
    text += row.text
  }
  return {
    text,
    rows,
    startRow: start + 1,
    endRow: end + 1,
    cols: terminal.cols,
    bufferType: buffer.type,
    joinHardBreaks,
    hardBreaks,
    fingerprint: JSON.stringify([buffer.type, terminal.cols, start, rowFingerprints]),
  }
}

export function terminalLinkRange(
  snapshot: TerminalLinkSnapshot,
  startIndex: number,
  endIndex: number,
): IBufferRange | null {
  if (startIndex < 0 || endIndex <= startIndex || endIndex > snapshot.text.length) {
    return null
  }
  const start = snapshot.rows.find(row => startIndex < row.startIndex + row.text.length)
  const end = snapshot.rows.find(row => endIndex - 1 < row.startIndex + row.text.length)
  if (!start || !end) {
    return null
  }
  return {
    start: { x: start.starts[startIndex - start.startIndex]!, y: start.row },
    end: { x: end.ends[endIndex - 1 - end.startIndex]!, y: end.row },
  }
}

export function isTerminalLinkSnapshotCurrent(
  terminal: Terminal,
  snapshot: TerminalLinkSnapshot,
): boolean {
  return (
    readTerminalLinkSnapshot(terminal, snapshot.startRow, snapshot.joinHardBreaks)?.fingerprint ===
    snapshot.fingerprint
  )
}
