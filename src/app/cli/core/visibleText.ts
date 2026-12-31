/**
 * Titles, note text, terminal output, file contents and agent replies are data written by other
 * programs; printed raw they could drive a person's terminal (ESC, OSC 52 clipboard writes, CR
 * overwrites, bidi reordering) or forge one of the CLI's own lines. Every place that shows such
 * data on a terminal goes through this helper.
 *
 * Notation: each replaced character becomes `\u` plus its four lowercase hex digits (ESC →
 * `\u001b`, RLO → `\u202e`). Replaced: C0 controls, DEL, C1 controls (U+0080–U+009F), the bidi
 * controls U+202A–U+202E and U+2066–U+2069, the bidi marks U+061C, U+200E and U+200F, and
 * U+2028/U+2029. A tab becomes a space and a newline
 * the two characters `\n`, unless `keepLines` (for `-o text`) keeps real newlines and tabs.
 * Ordinary text comes back unchanged, byte for byte.
 */
const BESIDE_LINES =
  '\\u007f-\\u009f\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069\\u2028\\u2029'
const UNSAFE = new RegExp(`[\\u0000-\\u001f${BESIDE_LINES}]`, 'gu')
/**
 * Without tab and newline, which `keepLines` keeps: V8 ends the process when one replace has some
 * 25 million matches, as the lines of an indented result can be.
 */
const UNSAFE_IN_LINES = new RegExp(`[\\u0000-\\u0008\\u000b-\\u001f${BESIDE_LINES}]`, 'gu')

export function visibleText(text: string, options: { keepLines?: boolean } = {}): string {
  return text.replace(options.keepLines ? UNSAFE_IN_LINES : UNSAFE, char => {
    if (char === '\t') {
      return ' '
    }
    if (char === '\n') {
      return '\\n'
    }
    return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
  })
}

/** A data value quoted for a stderr sentence: JSON.stringify, then what JSON leaves (C1, bidi). */
export function quotedText(text: string): string {
  return visibleText(JSON.stringify(text))
}
