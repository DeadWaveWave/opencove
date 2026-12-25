import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  observeTerminalScreen,
  readTerminalScreenDigest,
  subscribeTerminalScreenDigest,
  TERMINAL_SCREEN_DIGEST_INTERVAL_MS,
} from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalScreenDigest'
import { fakeTerminalScreen } from '../../support/fakeTerminalScreen'

const SHELL = { sessionId: 's1', isAgent: false }
const AGENT = { sessionId: 's1', isAgent: true }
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
    const terminal = fakeTerminalScreen(['one'])
    keep(observeTerminalScreen('n1', terminal))
    terminal.print(['two'])
    vi.advanceTimersByTime(5_000)
    expect(terminal.getLine).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)

    const listener = vi.fn()
    keep(subscribeTerminalScreenDigest('n1', SHELL, listener))
    expect(readTerminalScreenDigest('n1', 's1').lines).toEqual(['two'])
  })

  it('reads a busy terminal once per interval and tells only about changes', () => {
    const terminal = fakeTerminalScreen(['a'])
    keep(observeTerminalScreen('n1', terminal))
    const listener = vi.fn()
    keep(subscribeTerminalScreenDigest('n1', SHELL, listener))
    const first = readTerminalScreenDigest('n1', 's1')
    listener.mockClear()
    terminal.getLine.mockClear()

    for (let index = 0; index < 50; index += 1) {
      terminal.print(['a'])
    }
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(terminal.getLine).toHaveBeenCalledTimes(terminal.rows)
    expect(listener).not.toHaveBeenCalled()
    expect(readTerminalScreenDigest('n1', 's1')).toBe(first)

    terminal.print(['a', 'b'])
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(readTerminalScreenDigest('n1', 's1').lines).toEqual(['a', 'b'])
  })

  it('reads an agent as an agent when its card was there before its terminal', () => {
    keep(subscribeTerminalScreenDigest('n1', AGENT, vi.fn()))
    const terminal = fakeTerminalScreen([])
    keep(observeTerminalScreen('n1', terminal))
    terminal.print(['⏺ The build is green', '✻ Harmonizing… (42s)', '❯ '])
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(readTerminalScreenDigest('n1', 's1').lines).toEqual(['The build is green'])
  })

  it('keeps the same lines while only the meters of an agent move', () => {
    const terminal = fakeTerminalScreen([])
    keep(observeTerminalScreen('n1', terminal))
    const listener = vi.fn()
    keep(subscribeTerminalScreenDigest('n1', AGENT, listener))
    const print = (spinner: string) => {
      terminal.print(['⏺ The build is green', spinner, '❯ '])
      vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
      return readTerminalScreenDigest('n1', 's1')
    }
    const first = print('✻ Harmonizing… (42s · ↓ 2.1k tokens)')
    expect(first.chrome).toEqual({ model: null, tokens: '2.1k', contextLeft: null })
    listener.mockClear()
    // The seconds of the spinner are no news.
    expect(print('✻ Harmonizing… (43s · ↓ 2.1k tokens)')).toBe(first)
    expect(listener).not.toHaveBeenCalled()
    const second = print('✻ Harmonizing… (44s · ↓ 2.2k tokens)')
    expect(second.chrome?.tokens).toBe('2.2k')
    expect(second.lines).toBe(first.lines)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('knows when the shell waits for a command again', () => {
    const terminal = fakeTerminalScreen([])
    keep(observeTerminalScreen('n1', terminal))
    keep(subscribeTerminalScreenDigest('n1', SHELL, vi.fn()))
    const isAtPrompt = (rows: string[]) => {
      terminal.print(rows)
      vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
      return readTerminalScreenDigest('n1', 's1').isAtPrompt
    }
    // The cursor stands in the last of four rows.
    expect(isAtPrompt(['$ pnpm dev', 'ready', '', ''])).toBe(false)
    expect(isAtPrompt(['$ pnpm dev', 'ready', '^C', '$ '])).toBe(true)
  })

  it('keeps the text over a remount until the new terminal prints', () => {
    const old = fakeTerminalScreen(['before'])
    const disposeOld = keep(observeTerminalScreen('n1', old))
    keep(subscribeTerminalScreenDigest('n1', SHELL, vi.fn()))
    const next = fakeTerminalScreen([])
    keep(observeTerminalScreen('n1', next))
    // The old terminal is taken down after the new one took its place.
    disposeOld()
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(readTerminalScreenDigest('n1', 's1').lines).toEqual(['before'])
    next.print(['after'])
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(readTerminalScreenDigest('n1', 's1').lines).toEqual(['after'])
  })

  it('shows nothing of a session once another one has its window', () => {
    const old = fakeTerminalScreen(['12 passed'])
    const disposeOld = keep(observeTerminalScreen('n1', old))
    const unsubscribe = keep(subscribeTerminalScreenDigest('n1', SHELL, vi.fn()))
    expect(readTerminalScreenDigest('n1', 's1').lines).toEqual(['12 passed'])
    const lines = () => readTerminalScreenDigest('n1', 's2').lines
    expect(lines()).toEqual([])

    // The card may know of the new session before the terminal of the old one is taken down.
    keep(subscribeTerminalScreenDigest('n1', { ...SHELL, sessionId: 's2' }, vi.fn()))
    unsubscribe()
    expect(lines()).toEqual([])
    const next = fakeTerminalScreen([])
    keep(observeTerminalScreen('n1', next))
    disposeOld()
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(lines()).toEqual([])
    // The same words from the new session are its own.
    next.print(['12 passed'])
    vi.advanceTimersByTime(TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
    expect(lines()).toEqual(['12 passed'])
  })

  it('keeps what a window showed until its session started', () => {
    keep(observeTerminalScreen('n1', fakeTerminalScreen(['before'])))
    const unsubscribe = keep(
      subscribeTerminalScreenDigest('n1', { ...SHELL, sessionId: '' }, vi.fn()),
    )
    expect(readTerminalScreenDigest('n1', 's1').lines).toEqual(['before'])
    keep(subscribeTerminalScreenDigest('n1', SHELL, vi.fn()))
    unsubscribe()
    expect(readTerminalScreenDigest('n1', 's1').lines).toEqual(['before'])
  })
})
