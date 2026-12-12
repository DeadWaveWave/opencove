import { CliError } from './errors'
import { screenTokens } from './screen/tokens'
import { cellWidth, graphemes } from './screen/width'
import type { PresentationSnapshotTerminalResult } from '../../../shared/contracts/dto'

type Screen = { cells: (string | null)[][]; x: number; y: number; wrap: boolean }
type Snapshot = Pick<
  PresentationSnapshotTerminalResult,
  'cols' | 'rows' | 'bufferKind' | 'serializedScreen'
>

type Row = (string | null)[]

const rowText = (row: Row) => row.map(cell => cell ?? '').join('')
const withoutPadding = (text: string) => text.replace(/ +$/, '')

/** A disposable text projection of the canonical snapshot, never a PTY or run-state owner. */
export function replayScreen(snapshot: Snapshot, scrollbackLines = 0): string[] {
  const lines = replayRows(snapshot, scrollbackLines).rows.map(row => withoutPadding(rowText(row)))
  while (lines.length && !lines.at(-1)) {
    lines.pop()
  }
  return lines
}

/**
 * The output as the program printed it: rows that only wrapped at the right margin are one line
 * (what `tmux capture-pane -J` does), so a path or URL is never cut by the window's width. The
 * alternate buffer is a drawn screen and keeps its rows. `rows` counts the rows the lines came
 * from, which is what a capped history fills up with.
 */
export function replayOutput(
  snapshot: Snapshot,
  scrollbackLines = 0,
): { lines: string[]; rows: number } {
  const { rows, wrapped, padded, drawn } = replayRows(snapshot, scrollbackLines)
  const lines: string[] = []
  let last = 0
  rows.forEach((row, index) => {
    const text = rowText(row)
    if (!drawn && wrapped.has(row) && lines.length) {
      // The cell a wide character could not fit is the window's padding, not output.
      const before = padded.has(rows[index - 1]) ? lines.at(-1)!.slice(0, -1) : lines.at(-1)!
      lines[lines.length - 1] = before + text
    } else {
      lines.push(text)
    }
    if (withoutPadding(text)) {
      last = index + 1
    }
  })
  const trimmed = lines.map(withoutPadding)
  while (trimmed.length && !trimmed.at(-1)) {
    trimmed.pop()
  }
  return { lines: trimmed, rows: last }
}

/**
 * Replays the snapshot: its rows, the rows the right margin continued, the rows whose last cell
 * was left empty by a wide character that wrapped whole, and whether the buffer is a drawn screen.
 */
function replayRows(
  snapshot: Snapshot,
  scrollbackLines: number,
): { rows: Row[]; wrapped: WeakSet<Row>; padded: WeakSet<Row>; drawn: boolean } {
  const { cols, rows } = snapshot
  if (
    !Number.isSafeInteger(cols) ||
    !Number.isSafeInteger(rows) ||
    cols < 1 ||
    rows < 1 ||
    cols * rows > 1_000_000
  ) {
    throw new CliError('agent.screen_invalid', 5, 'Invalid terminal snapshot geometry.')
  }
  const blank = (): Row => Array<string | null>(cols).fill(' ')
  /** Rows the cursor reached by running off the right margin: each continues the row above. */
  const wrapped = new WeakSet<Row>()
  const padded = new WeakSet<Row>()
  const create = (): Screen => ({
    cells: Array.from({ length: rows }, blank),
    x: 0,
    y: 0,
    wrap: false,
  })
  const history: Row[] = []
  const normal = create()
  let alternate: Screen | undefined
  let active = normal
  const clampX = (x: number) => Math.max(0, Math.min(cols - 1, x))
  const clampY = (y: number) => Math.max(0, Math.min(rows - 1, y))
  const lineFeed = () => {
    active.wrap = false
    if (active.y < rows - 1) {
      active.y++
    } else {
      const scrolled = active.cells.shift()!
      if (active === normal && scrollbackLines > 0) {
        history.push(scrolled)
        if (history.length > scrollbackLines) {
          history.shift()
        }
      }
      active.cells.push(blank())
    }
  }
  const clearCell = (row: Row, x: number) => {
    if (row[x] === null && x > 0) {
      row[x - 1] = ' '
    }
    if (row[x + 1] === null) {
      row[x + 1] = ' '
    }
    row[x] = ' '
  }
  const erase = (y: number, start: number, end: number) => {
    for (let x = start; x <= end; x++) {
      clearCell(active.cells[y], x)
    }
    if (end === cols - 1) {
      // The padding a wide character left in the last cell is erased with it.
      padded.delete(active.cells[y])
    }
  }
  /** An erased row starts a new line, as in the terminal that produced the snapshot. */
  const startsLine = (y: number) => {
    wrapped.delete(active.cells[y])
    padded.delete(active.cells[y])
  }
  const print = (text: string) => {
    const width = cellWidth(text)
    if (!width) {
      let x = active.wrap ? cols - 1 : active.x - 1
      while (x > 0 && active.cells[active.y][x] === null) {
        x--
      }
      if (x >= 0) {
        active.cells[active.y][x] += text
      }
      return
    }
    if (width > cols) {
      return
    }
    if (active.wrap || active.x + width > cols) {
      if (!active.wrap) {
        padded.add(active.cells[active.y])
      }
      active.x = 0
      lineFeed()
      wrapped.add(active.cells[active.y])
    }
    const row = active.cells[active.y]
    if (active.x + width === cols) {
      // The last cell holds output now, not padding.
      padded.delete(row)
    }
    for (let i = 0; i < width; i++) {
      clearCell(row, active.x + i)
    }
    row[active.x] = text
    if (width === 2) {
      row[active.x + 1] = null
    }
    active.wrap = active.x + width === cols
    active.x = Math.min(cols - 1, active.x + width)
  }
  for (const token of screenTokens(snapshot.serializedScreen)) {
    if (token.type === 'text') {
      for (const { segment } of graphemes(token.value)) {
        print(segment)
      }
    } else if (token.type === 'control') {
      if (['\n', '\v', '\f'].includes(token.value)) {
        lineFeed()
      } else if (token.value === '\r') {
        active.x = 0
        active.wrap = false
      } else if (token.value === '\b') {
        active.x = clampX(active.x - 1)
        active.wrap = false
      } else if (token.value === '\t') {
        active.x = clampX((Math.floor(active.x / 8) + 1) * 8)
        active.wrap = false
      }
    } else if ('params' in token) {
      if (/^\?[\d;]+$/.test(token.params)) {
        // The serializer concatenates normal + alternate content. Other DEC modes have no text effect.
        if (
          token.params
            .slice(1)
            .split(';')
            .some(p => ['47', '1047', '1049'].includes(p))
        ) {
          if (token.final === 'h') {
            alternate = create()
            active = alternate
          } else if (token.final === 'l') {
            active = normal
          }
        }
        continue
      }
      if (!/^[\d;]*$/.test(token.params)) {
        continue
      }
      const params = token.params.split(';').map(Number)
      const n = (i = 0, fallback = 1) => params[i] || fallback
      const { final } = token
      if ('ABCDEFGHfd'.includes(final)) {
        active.wrap = false
      }
      switch (final) {
        case 'A':
          active.y = clampY(active.y - n())
          break
        case 'B':
          active.y = clampY(active.y + n())
          break
        case 'C':
          active.x = clampX(active.x + n())
          break
        case 'D':
          active.x = clampX(active.x - n())
          break
        case 'E':
          active.y = clampY(active.y + n())
          active.x = 0
          break
        case 'F':
          active.y = clampY(active.y - n())
          active.x = 0
          break
        case 'G':
          active.x = clampX(n() - 1)
          break
        case 'H':
        case 'f':
          active.y = clampY(n() - 1)
          active.x = clampX(n(1) - 1)
          break
        case 'd':
          active.y = clampY(n() - 1)
          break
        case 'X':
          active.wrap = false
          erase(active.y, active.x, Math.min(cols - 1, active.x + n() - 1))
          break
        case 'K': {
          const mode = n(0, 0)
          if ([0, 1, 2].includes(mode)) {
            erase(active.y, mode === 0 ? active.x : 0, mode === 1 ? active.x : cols - 1)
            if (mode === 2 || (mode === 0 && active.x === 0)) {
              startsLine(active.y)
            }
          }
          break
        }
        case 'J': {
          const mode = n(0, 0)
          if (mode === 0 || mode === 1) {
            erase(active.y, mode === 0 ? active.x : 0, mode === 1 ? active.x : cols - 1)
            if (mode === 1 || active.x === 0) {
              startsLine(active.y)
            }
            for (let y = mode === 0 ? active.y + 1 : 0; y < (mode === 0 ? rows : active.y); y++) {
              erase(y, 0, cols - 1)
              startsLine(y)
            }
          } else if (mode === 3) {
            history.length = 0
          } else if (mode === 2) {
            active.cells = Array.from({ length: rows }, blank)
          }
          break
        }
      }
    }
  }
  const selected =
    snapshot.bufferKind === 'normal'
      ? normal
      : snapshot.bufferKind === 'alternate'
        ? (alternate ?? normal)
        : active
  return {
    rows: [...(selected === normal ? history : []), ...selected.cells],
    wrapped,
    padded,
    drawn: selected !== normal,
  }
}
