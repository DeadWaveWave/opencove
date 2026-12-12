import { cellWidth, graphemes } from './screen/width'

/**
 * Terminal columns a text takes: East Asian Wide/Fullwidth and emoji are two, combining marks,
 * joiners and variation selectors none, everything else one. Measured per grapheme cluster with
 * the same cell table the screen replay uses.
 */
export function displayWidth(text: string): number {
  let width = 0
  for (const { segment } of graphemes(text)) {
    width += cellWidth(segment)
  }
  return width
}

export function padEndDisplay(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - displayWidth(text)))
}

/** At most `width` columns; a cut text ends with `…` and never splits a grapheme cluster. */
export function truncateDisplay(text: string, width: number): string {
  if (displayWidth(text) <= width) {
    return text
  }
  let kept = ''
  let used = 0
  for (const { segment } of graphemes(text)) {
    const cells = cellWidth(segment)
    if (used + cells > width - 1) {
      break
    }
    kept += segment
    used += cells
  }
  return kept + '…'
}
