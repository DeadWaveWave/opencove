// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useIgnoredPaneClick } from './useIgnoredPaneClick'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

// The click that ends a marquee or a pane drag must not clear the selection it just made. The
// hook keeps that one-shot memory privately and hands out only its two operations (S9 of #647), so
// no other hook holds a ref into it.
describe('useIgnoredPaneClick', () => {
  it('has nothing to ignore until a click is queued', () => {
    const { result } = renderHook(() => useIgnoredPaneClick())

    expect(result.current.consumeIgnoredPaneClick()).toBe(false)
  })

  it('ignores one click and clears the queue as it does', () => {
    const { result } = renderHook(() => useIgnoredPaneClick())

    act(() => result.current.queueIgnoreNextPaneClick())

    expect(result.current.consumeIgnoredPaneClick()).toBe(true)
    expect(result.current.consumeIgnoredPaneClick()).toBe(false)
  })

  it('forgets the queued click after the next task, when the click never came', () => {
    const { result } = renderHook(() => useIgnoredPaneClick())
    act(() => result.current.queueIgnoreNextPaneClick())

    act(() => {
      vi.advanceTimersByTime(1)
    })

    expect(result.current.consumeIgnoredPaneClick()).toBe(false)
  })

  it('keeps the identity of both operations across renders', () => {
    const { result, rerender } = renderHook(() => useIgnoredPaneClick())
    const first = result.current

    rerender()

    expect(result.current.queueIgnoreNextPaneClick).toBe(first.queueIgnoreNextPaneClick)
    expect(result.current.consumeIgnoredPaneClick).toBe(first.consumeIgnoredPaneClick)
  })
})
