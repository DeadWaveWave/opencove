declare global {
  interface Window {
    /** Test-only: E2E windows never have focus, so the wall ignores focus until a spec opts in. */
    __opencovePixelWallRealFocus?: boolean
  }
}

/**
 * Whether the window is the one the user is working in, for the wall's frame loop.
 *
 * The window's focus, as main reports it, is the only source: it sees a smaller app in front,
 * minimise and hide, and it stays on while a Website node's view holds the keyboard (which takes
 * document focus away from this page). The browser build supplies the same bridge from the
 * document's focus. Only without a bridge does the document's own focus decide. The window is in
 * front until main answers, so a slow answer never starts the wall dark.
 */
export function observeWallFocus(onChange: (focused: boolean) => void): {
  isFocused: () => boolean
  dispose: () => void
} {
  const windowChrome = window.opencoveApi?.windowChrome
  const hasBridge =
    typeof windowChrome?.onFocusChange === 'function' && typeof windowChrome.getFocus === 'function'
  let focused = hasBridge || typeof document === 'undefined' ? true : document.hasFocus()
  let reported = true

  const compute = (): boolean => {
    // E2E runners never have focus; every other spec expects the wall to animate there.
    if (window.opencoveApi?.meta?.isTest && !window.__opencovePixelWallRealFocus) {
      return true
    }
    return focused
  }
  const sync = (): void => {
    const next = compute()
    if (next !== reported) {
      reported = next
      onChange(next)
    }
  }
  reported = compute()

  let disposed = false
  if (!hasBridge || !windowChrome) {
    const onDocumentFocus = (): void => {
      focused = document.hasFocus()
      sync()
    }
    window.addEventListener('focus', onDocumentFocus)
    window.addEventListener('blur', onDocumentFocus)
    return {
      isFocused: () => reported,
      dispose: () => {
        disposed = true
        window.removeEventListener('focus', onDocumentFocus)
        window.removeEventListener('blur', onDocumentFocus)
      },
    }
  }

  // A change that lands while the first answer is in flight is newer than that answer.
  let hasChanged = false
  const unsubscribe = windowChrome.onFocusChange(state => {
    hasChanged = true
    focused = state.isFocused
    sync()
  })
  void windowChrome
    .getFocus()
    .then(state => {
      if (!disposed && !hasChanged) {
        focused = state.isFocused
        sync()
      }
    })
    .catch(() => undefined)

  return {
    isFocused: () => reported,
    dispose: () => {
      disposed = true
      unsubscribe()
    },
  }
}
