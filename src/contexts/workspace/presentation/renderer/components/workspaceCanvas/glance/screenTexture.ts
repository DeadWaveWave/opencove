import { countCells, type GlanceLine } from './glanceText'

/** What a line of output reports; most lines report nothing. */
export type ScreenTone = 'text' | 'pass' | 'fail'

/**
 * A terminal's lines as a picture, the way an editor draws its minimap: every word is a bar in its
 * own place, so what shows is the shape of the output. One cell is one unit wide and one line one
 * unit high; the stylesheet decides how large a unit is on screen.
 */
export interface ScreenTexture {
  columns: number
  rows: number
  /** One path for each tone and age, so a terminal costs a handful of shapes whatever it prints. */
  strokes: readonly { tone: ScreenTone; age: number; d: string }[]
}

/** Further right is outside a card of any size. */
const MAX_COLUMNS = 120
/** Lines from the newest up that are of the first and the second age; the rest is the past. */
const AGES = [3, 8] as const

const word = (words: string): RegExp =>
  // Not a part of a name or a path: `error.ts` reports nothing.
  new RegExp(`(?<![\\w./\\\\-])(?:${words})(?![\\w/\\\\-]|\\.\\w)`, 'iu')
/** "0 failed" and "no errors" are good news. */
const NO_FAILURE =
  /(?<![\w.])(?:0|no) (?:errors?|fail(?:ed|ures?|ing)?|problems?|vulnerabilities)\b/giu
const FAIL_MARK = /(?:^|\s)[✗✘✖×❌](?=\s|$)|ELIFECYCLE|\bERR!/u
const FAIL = word('errors?|fail(?:ed|ure|ures|ing)?|fatal|panic|exception|not ok')
const PASS_MARK = /(?:^|\s)[✓✔√✅](?=\s|$)/u
const PASS = word('pass(?:ed|ing)?|ok|success(?:ful|fully)?')

export function readScreenTone(line: string): ScreenTone {
  const rest = line.replace(NO_FAILURE, '')
  if (FAIL_MARK.test(rest) || FAIL.test(rest)) {
    return 'fail'
  }
  return rest !== line || PASS_MARK.test(rest) || PASS.test(rest) ? 'pass' : 'text'
}

function readAge(linesAfter: number): number {
  const age = AGES.findIndex(limit => linesAfter < limit)
  return age < 0 ? AGES.length : age
}

interface TextureRow {
  text: string
  tone: ScreenTone
  age: number
}

function drawRows(rows: readonly TextureRow[]): ScreenTexture {
  const strokes = new Map<string, { tone: ScreenTone; age: number; d: string }>()
  let columns = 1
  rows.forEach(({ text: line, tone, age }, row) => {
    let d = ''
    for (const match of line.matchAll(/\S+/gu)) {
      const start = countCells(line.slice(0, match.index))
      const length = Math.min(countCells(match[0]), MAX_COLUMNS - start)
      if (length <= 0) {
        break
      }
      d += `M${start} ${row + 0.5}h${length}`
      columns = Math.max(columns, start + length)
    }
    if (d) {
      const key = `${tone} ${age}`
      const stroke = strokes.get(key)
      if (stroke) {
        stroke.d += d
      } else {
        strokes.set(key, { tone, age, d })
      }
    }
  })
  return { columns, rows: rows.length, strokes: [...strokes.values()] }
}

/** The rows of a terminal, newest last. No row of a full-screen program is newer than the others. */
export function drawScreenTexture(
  lines: readonly string[],
  { isFullScreen = false }: { isFullScreen?: boolean } = {},
): ScreenTexture {
  return drawRows(
    lines.map((text, row) => ({
      text,
      tone: readScreenTone(text),
      age: isFullScreen ? 1 : readAge(lines.length - 1 - row),
    })),
  )
}

/** Between these a reader takes a breath, so a bar ends there as it does at a space. */
const PAUSES = /[，。、；：！？（）“”《》]/gu
/** A page is laid out for its own width; a paragraph of it wraps at about this many cells. */
const PAGE_COLUMNS = 40

/** A document as its writer sees it from afar: headings stand out, a blank row before each. */
export function drawPageTexture(lines: readonly GlanceLine[]): ScreenTexture {
  const rows: TextureRow[] = []
  lines.forEach(({ kind, text }, index) => {
    const age = kind === 'heading' ? 0 : 1
    if (kind === 'code') {
      rows.push({ text, tone: 'text', age })
      return
    }
    if (kind === 'heading' && index > 0) {
      rows.push({ text: '', tone: 'text', age })
    }
    const indent = kind === 'item' ? '  ' : ''
    let row = kind === 'item' ? '-' : ''
    const words = text.replace(PAUSES, ' ').split(/\s+/u).filter(Boolean)
    for (const next of words) {
      const cells = countCells(row)
      if (cells > indent.length && cells + countCells(next) > PAGE_COLUMNS) {
        rows.push({ text: row, tone: 'text', age })
        row = indent
      }
      row += `${row.trim() ? ' ' : ''}${next}`
    }
    rows.push({ text: row, tone: 'text', age })
  })
  return drawRows(rows)
}

/** Up to the newest line that says something: a rule or a progress bar under it does not. */
export function dropSilentEnd(lines: readonly string[]): readonly string[] {
  const last = lines.findLastIndex(line => /[\p{L}\p{N}]{2}/u.test(line))
  return last === lines.length - 1 ? lines : lines.slice(0, last + 1)
}
