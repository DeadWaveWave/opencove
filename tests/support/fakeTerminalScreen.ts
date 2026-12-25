import { vi } from 'vitest'

/** A terminal the cards can read (observeTerminalScreen). Its cursor stands in the last row. */
export function fakeTerminalScreen(initial: readonly string[] = [], height = 4) {
  let rows = initial
  const listeners = new Set<() => void>()
  const getLine = vi.fn((row: number) => {
    const text = rows[row]
    return text === undefined ? undefined : { isWrapped: false, translateToString: () => text }
  })
  return {
    rows: height,
    buffer: { active: { type: 'normal' as const, baseY: 0, cursorY: height - 1, getLine } },
    onWriteParsed: (listener: () => void) => {
      listeners.add(listener)
      return { dispose: () => listeners.delete(listener) }
    },
    print: (next: readonly string[]) => {
      rows = next
      listeners.forEach(listener => listener())
    },
    getLine,
  }
}
