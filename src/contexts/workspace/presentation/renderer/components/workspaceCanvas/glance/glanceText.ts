/** One line of a note, a file or a reply as a card reads it: no markers, only what they meant. */
export interface GlanceLine {
  kind: 'heading' | 'text' | 'item' | 'code'
  text: string
}

/** A card shows the start of a text; reading further costs layout and shows nothing. */
const MAX_LINES = 28
const MAX_LINE_CHARS = 400

/** What files really write as HTML; other words in angle brackets are text, like `<branch>`. */
const HTML_TAG =
  /<\/?(?:a|b|br|center|code|details|div|em|h[1-6]|hr|i|img|kbd|li|ol|p|picture|pre|source|span|strong|sub|summary|sup|table|tbody|td|th|thead|tr|u|ul)(?:\s[^<>]*=[^<>]*)?\s*\/?>/gi

function plainInline(text: string): string {
  // Code is literal: `__init__.py` and `Map<string, Node>` keep every character.
  const code: string[] = []
  return text
    .replace(/`([^`]+)`/g, (_, span: string) => `\uE000${code.push(span) - 1}\uE000`)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/(^|[^\w*])\*([^\s*][^*]*)\*(?!\w)/g, '$1$2')
    .replace(HTML_TAG, '')
    .replace(/\uE000(\d+)\uE000/g, (_, index: string) => code[Number(index)] ?? '')
    .trim()
}

/**
 * Reads Markdown as short plain lines. `joinWrapped` puts a paragraph's wrapped lines back
 * together, as files wrap theirs; a note keeps the line breaks its writer typed.
 */
export function readGlanceLines(
  source: string,
  { joinWrapped = false }: { joinWrapped?: boolean } = {},
): GlanceLine[] {
  const lines: GlanceLine[] = []
  const rows = source.replace(/\r\n?/g, '\n').split('\n')
  let index = 0
  if (rows[0]?.trim() === '---') {
    const end = rows.findIndex((row, at) => at > 0 && row.trim() === '---')
    index = end > 0 ? end + 1 : 0
  }
  let fenced = false
  let paragraphOpen = false
  const push = (kind: GlanceLine['kind'], text: string) => {
    const clipped = text.slice(0, MAX_LINE_CHARS)
    if (clipped) {
      lines.push({ kind, text: clipped })
    }
  }
  for (; index < rows.length && lines.length < MAX_LINES; index += 1) {
    const row = rows[index] ?? ''
    const text = row.trim()
    if (/^(```|~~~)/.test(text)) {
      fenced = !fenced
      paragraphOpen = false
      continue
    }
    if (fenced) {
      push('code', row.trimEnd())
      continue
    }
    if (!text || /^([-*_])(\s*\1){2,}$/.test(text) || /^\|?[\s:|-]+\|[\s:|-]*$/.test(text)) {
      paragraphOpen = false
      continue
    }
    const heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(text)
    if (heading) {
      push('heading', plainInline(heading[1] ?? ''))
      paragraphOpen = false
      continue
    }
    const item = /^(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(text)
    if (item) {
      push('item', plainInline(item[1] ?? ''))
      paragraphOpen = joinWrapped
      continue
    }
    const plain = plainInline(text.replace(/^(>\s?)+/, '').replace(/^\||\|$/g, ''))
    const open = paragraphOpen ? lines.at(-1) : undefined
    if (open && plain) {
      open.text = `${open.text} ${plain}`.slice(0, MAX_LINE_CHARS)
      continue
    }
    push('text', plain)
    paragraphOpen = joinWrapped
  }
  return lines
}

/** The start of a source file, as its lines. */
export function readCodeLines(source: string): GlanceLine[] {
  return source
    .split('\n', MAX_LINES * 2)
    .filter(row => row.trim())
    .slice(0, MAX_LINES)
    .map(row => ({ kind: 'code', text: row.trimEnd().slice(0, MAX_LINE_CHARS) }))
}

/** How long a turn has run: 1:12, and 1:02:03 past an hour. */
export function formatClock(elapsedMs: number): string {
  const total = Math.max(0, Math.floor(elapsedMs / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`
}

/**
 * Lets a command break at its spaces only. A browser also breaks after a hyphen or a question mark,
 * and `--watch` torn in two reads as another command; a word joiner takes no room and holds it
 * together.
 */
export function keepWordsWhole(text: string): string {
  return text.replace(/[-?](?=\S)/g, '$&\u2060')
}

/** Characters that take two cells, and between which a browser may break a line. */
const WIDE =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff01-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/gu

/** How many cells of a terminal a text takes. */
export function countCells(text: string): number {
  return [...text].length + (text.match(WIDE)?.length ?? 0)
}

/** The room a text needs in cells before a line of it can be written without tearing a word. */
export function longestWordCells(text: string): number {
  const words = text.split(WIDE).flatMap(run => run.split(/\s+/u))
  // A wide character stands alone: a line may break on either side of it.
  return Math.max(...words.map(word => [...word].length), text.match(WIDE) ? 2 : 0)
}
