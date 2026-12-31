// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WindowFocusState } from '../../../src/shared/contracts/dto'
import { observeWallFocus } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallFocusApi'

function installWindow({ isTest = false }: { isTest?: boolean } = {}) {
  const listeners = new Set<(state: WindowFocusState) => void>()
  let answer: (state: WindowFocusState) => void = () => undefined
  const unsubscribe = vi.fn()
  const windowChrome = {
    getFocus: vi.fn(
      () =>
        new Promise<WindowFocusState>(resolve => {
          answer = resolve
        }),
    ),
    onFocusChange: vi.fn((listener: (state: WindowFocusState) => void) => {
      listeners.add(listener)
      return () => {
        unsubscribe()
        listeners.delete(listener)
      }
    }),
  }
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    writable: true,
    value: { meta: { isTest }, windowChrome },
  })
  let documentFocused = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => documentFocused)
  return {
    mainEvent: (isFocused: boolean) => listeners.forEach(listener => listener({ isFocused })),
    answerGetFocus: async (isFocused: boolean) => {
      answer({ isFocused })
      await Promise.resolve()
      await Promise.resolve()
    },
    setDocumentFocus: (focused: boolean) => {
      documentFocused = focused
      window.dispatchEvent(new Event(focused ? 'focus' : 'blur'))
    },
    unsubscribe,
    listeners,
  }
}

describe('pixel wall focus', () => {
  beforeEach(() => {
    delete (window as { __opencovePixelWallRealFocus?: boolean }).__opencovePixelWallRealFocus
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: undefined,
    })
  })

  it('is in front until main answers, then follows the main process blur and focus', () => {
    const env = installWindow()
    const onChange = vi.fn()
    const focus = observeWallFocus(onChange)
    expect(focus.isFocused()).toBe(true)

    env.mainEvent(false)
    expect(focus.isFocused()).toBe(false)
    expect(onChange).toHaveBeenLastCalledWith(false)

    env.mainEvent(true)
    expect(focus.isFocused()).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith(true)
    focus.dispose()
  })

  it('takes the window’s focus as the only source: the document losing focus to a Website view changes nothing', () => {
    const env = installWindow()
    const onChange = vi.fn()
    const focus = observeWallFocus(onChange)

    // A Website node's view takes document focus while the window stays the focused one.
    env.setDocumentFocus(false)
    expect(focus.isFocused()).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    env.mainEvent(false)
    expect(focus.isFocused()).toBe(false)
    env.setDocumentFocus(true)
    expect(focus.isFocused()).toBe(false)
    env.mainEvent(true)
    expect(focus.isFocused()).toBe(true)
    focus.dispose()
  })

  it('starts from main’s answer, and lets a newer event win over a slow answer', async () => {
    const env = installWindow()
    const focus = observeWallFocus(vi.fn())
    await env.answerGetFocus(false)
    expect(focus.isFocused()).toBe(false)
    focus.dispose()

    const second = installWindow()
    const raced = observeWallFocus(vi.fn())
    second.mainEvent(false)
    await second.answerGetFocus(true)
    expect(raced.isFocused()).toBe(false)
    raced.dispose()
  })

  it('reports only changes', () => {
    const env = installWindow()
    const onChange = vi.fn()
    const focus = observeWallFocus(onChange)
    env.mainEvent(true)
    env.mainEvent(false)
    env.mainEvent(false)
    expect(onChange).toHaveBeenCalledTimes(1)
    focus.dispose()
  })

  it('keeps the E2E runner, which never has focus, animating unless a test asks for real focus', async () => {
    const env = installWindow({ isTest: true })
    const focus = observeWallFocus(vi.fn())
    env.mainEvent(false)
    await env.answerGetFocus(false)
    env.setDocumentFocus(false)
    expect(focus.isFocused()).toBe(true)
    ;(window as { __opencovePixelWallRealFocus?: boolean }).__opencovePixelWallRealFocus = true
    env.mainEvent(false)
    expect(focus.isFocused()).toBe(false)
    focus.dispose()
  })

  it('stops listening on dispose, and ignores a late answer from main', async () => {
    const env = installWindow()
    const onChange = vi.fn()
    const focus = observeWallFocus(onChange)
    focus.dispose()
    expect(env.unsubscribe).toHaveBeenCalledTimes(1)
    expect(env.listeners.size).toBe(0)

    await env.answerGetFocus(false)
    expect(onChange).not.toHaveBeenCalled()
    expect(focus.isFocused()).toBe(true)
  })

  describe('without a window chrome bridge', () => {
    beforeEach(() => {
      Object.defineProperty(window, 'opencoveApi', {
        configurable: true,
        writable: true,
        value: undefined,
      })
    })

    it('starts from the document’s focus and follows its focus and blur events', () => {
      let documentFocused = false
      vi.spyOn(document, 'hasFocus').mockImplementation(() => documentFocused)
      const onChange = vi.fn()
      const focus = observeWallFocus(onChange)
      expect(focus.isFocused()).toBe(false)

      documentFocused = true
      window.dispatchEvent(new Event('focus'))
      expect(focus.isFocused()).toBe(true)
      expect(onChange).toHaveBeenLastCalledWith(true)

      documentFocused = false
      window.dispatchEvent(new Event('blur'))
      expect(focus.isFocused()).toBe(false)
      expect(onChange).toHaveBeenLastCalledWith(false)
      focus.dispose()
    })

    it('stops listening to the document on dispose', () => {
      let documentFocused = true
      vi.spyOn(document, 'hasFocus').mockImplementation(() => documentFocused)
      const onChange = vi.fn()
      const focus = observeWallFocus(onChange)
      focus.dispose()

      documentFocused = false
      window.dispatchEvent(new Event('blur'))
      documentFocused = true
      window.dispatchEvent(new Event('focus'))
      expect(onChange).not.toHaveBeenCalled()
    })
  })
})
