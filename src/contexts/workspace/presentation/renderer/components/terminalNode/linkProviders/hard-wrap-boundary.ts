import type { IBufferLine } from '@xterm/xterm'

// Real Claude Code / Codex captures at 60, 90 and 120 columns leave at most one
// empty cell when a wide character cannot fit. Indentation alone proves nothing.
const HARD_WRAP_EDGE_TOLERANCE = 1

export function isTerminalHardWrapBoundary(
  upper: IBufferLine | undefined,
  lower: IBufferLine | undefined,
  cols: number,
): boolean {
  if (!upper || !lower || lower.isWrapped || !lower.translateToString(true).trim()) {
    return false
  }
  for (let column = cols - 1; column >= Math.max(0, cols - 2); column--) {
    const cell = upper.getCell(column)
    if (cell?.getChars().trim()) {
      return column + cell.getWidth() >= cols - HARD_WRAP_EDGE_TOLERANCE
    }
  }
  return false
}
