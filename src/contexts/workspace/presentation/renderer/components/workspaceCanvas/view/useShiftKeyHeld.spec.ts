// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useShiftKeyHeld } from './useShiftKeyHeld'

function press(type: 'keydown' | 'keyup', target: EventTarget = window, key = 'Shift') {
  act(() => {
    target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true }))
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

// The Shift key is input observation of the view (S9 of #647): one hook holds it as state and the
// pointer handlers read `event.shiftKey`. Moved from the lifecycle hook, which kept a ref and a
// setter in the canvas state for it.
describe('useShiftKeyHeld', () => {
  it('is true between Shift down and Shift up', () => {
    const { result } = renderHook(() => useShiftKeyHeld())
    expect(result.current).toBe(false)

    press('keydown')
    expect(result.current).toBe(true)

    press('keyup')
    expect(result.current).toBe(false)
  })

  it('ignores other keys', () => {
    const { result } = renderHook(() => useShiftKeyHeld())

    press('keydown', window, 'a')

    expect(result.current).toBe(false)
  })

  it('ignores a Shift pressed in an editable target', () => {
    const { result } = renderHook(() => useShiftKeyHeld())
    const input = document.createElement('input')
    document.body.append(input)

    press('keydown', input)

    expect(result.current).toBe(false)
  })

  it('lets go of Shift when the window loses focus', () => {
    const { result } = renderHook(() => useShiftKeyHeld())
    press('keydown')

    act(() => {
      window.dispatchEvent(new Event('blur'))
    })

    expect(result.current).toBe(false)
  })

  // The E2E harness presses Shift, then focuses other windows; its blur must not release it.
  it('keeps Shift held across a blur in the test build', () => {
    vi.stubGlobal('opencoveApi', { meta: { isTest: true } })
    const { result } = renderHook(() => useShiftKeyHeld())
    press('keydown')

    act(() => {
      window.dispatchEvent(new Event('blur'))
    })

    expect(result.current).toBe(true)
  })

  it('stops listening when it unmounts', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    const { unmount } = renderHook(() => useShiftKeyHeld())

    unmount()

    for (const type of ['keydown', 'keyup', 'blur']) {
      const added = add.mock.calls.filter(([name]) => name === type).length
      const removed = remove.mock.calls.filter(([name]) => name === type).length
      expect(removed).toBe(added)
    }
    add.mockRestore()
    remove.mockRestore()
  })
})
