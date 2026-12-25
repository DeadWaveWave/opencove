import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  observeTerminalScreen,
  readTerminalScreenDigest,
  subscribeTerminalScreenDigest,
  TERMINAL_SCREEN_DIGEST_INTERVAL_MS,
} from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalScreenDigest'

function fakeTerminal(initial: string[]) {
  let rows = initial
  const listeners = new Set<() => void>()
  const getLine = vi.fn((row: number) =>
    rows[row] === undefined ? undefined : { isWrapped: false, translateToString: () => rows[row] },
  )
  return {
    rows: 4,
    buffer: { active: { type: 'normal' as const, baseY: 0, cursorY: 3, getLine } },
    onWriteParsed: (listener: () => void) => {
      listeners.add(listener)
      return { dispose: () => listeners.delete(listener) }
    },
    print: (next: string[]) => {
      rows = next
      listeners.forEach(listener => listener())
    },
    getLine,
  }
}

const cleanups: (() => void)[] = []
const keep = (cleanup: () => void) => {
  cleanups.push(cleanup)
  return cleanup
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  vi.useRealTimers()
})

describe('terminal screen digest', () => {
  it('reads nothing while nobody looks, and at once for the first who does', () => {
    const terminal = fakeTerminal(['one'])
    keep(observeTerminalScreen('n1', terminal))
    terminal.print(['two'])
    vi.advanceTimersByTime(5_000)
    expect(terminal.getLine).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)

    const listener = vi.fn()
    keep(subscribeTerminalScreenDigest('n1', false, listener))
    expect(readTerminalScreenDigest('n1').lines).toEqual(['two'])
  })

  it('reads a busy terminal once per interval and tells only about changes', () => {
    const terminal = fakeTerminal(['a'])
    keep(observeTerminalScreen('n1', terminal))
    const listener = vi.fn()
    keep(subscribeTerminalScreenDigest('n1', false, listener))
    const first = readTerminalScreenDigest('n1')
    listener.mockClear()
    terminal.getLine.mockClear()

    for (let index = 0; index < 50; index += 1) {
      terminal.print(['a'])
    }
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(terminal.getLine).toHaveBeenCalledTimes(terminal.rows)
    expect(listener).not.toHaveBeenCalled()
    expect(readTerminalScreenDigest('n1')).toBe(first)

    terminal.print(['a', 'b'])
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(readTerminalScreenDigest('n1').lines).toEqual(['a', 'b'])
  })

  it('reads an agent as an agent when its card was there before its terminal', () => {
    keep(subscribeTerminalScreenDigest('n1', true, vi.fn()))
    const terminal = fakeTerminal([])
    keep(observeTerminalScreen('n1', terminal))
    terminal.print(['⏺ The build is green', '✻ Harmonizing… (42s)', '❯ '])
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(readTerminalScreenDigest('n1').lines).toEqual(['The build is green'])
  })

  it('keeps the text over a remount until the new terminal prints', () => {
    const old = fakeTerminal(['before'])
    const disposeOld = keep(observeTerminalScreen('n1', old))
    keep(subscribeTerminalScreenDigest('n1', false, vi.fn()))
    const next = fakeTerminal([])
    keep(observeTerminalScreen('n1', next))
    // The old terminal is taken down after the new one took its place.
    disposeOld()
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(readTerminalScreenDigest('n1').lines).toEqual(['before'])
    next.print(['after'])
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(readTerminalScreenDigest('n1').lines).toEqual(['after'])
  })
})
