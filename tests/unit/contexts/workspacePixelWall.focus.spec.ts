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

    // The document still reports focus: only main knows the window is behind another app,
    // or minimised, or hidden.
    env.mainEvent(false)
    expect(focus.isFocused()).toBe(false)
    expect(onChange).toHaveBeenLastCalledWith(false)

    env.mainEvent(true)
    expect(focus.isFocused()).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith(true)
    focus.dispose()
  })

  it('also stops when the document loses focus, and needs both to be in front', () => {
    const env = installWindow()
    const focus = observeWallFocus(vi.fn())

    env.setDocumentFocus(false)
    expect(focus.isFocused()).toBe(false)
    env.mainEvent(false)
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

  it('falls back to the document alone without a window chrome bridge, and stops listening on dispose', () => {
    const env = installWindow()
    const focus = observeWallFocus(vi.fn())
    focus.dispose()
    expect(env.unsubscribe).toHaveBeenCalledTimes(1)
    expect(env.listeners.size).toBe(0)

    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: undefined,
    })
    const bare = observeWallFocus(vi.fn())
    env.setDocumentFocus(false)
    expect(bare.isFocused()).toBe(false)
    bare.dispose()
  })
})
