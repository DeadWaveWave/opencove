declare global {
  interface Window {
    /** Test-only: E2E windows never have focus, so the wall ignores focus until a spec opts in. */
    __opencovePixelWallRealFocus?: boolean
  }
}

/**
 * Whether the window is the one the user is working in, for the wall's frame loop.
 *
 * Main knows best (a smaller app in front of OpenCove, minimise and hide never make the page
 * hidden); the document's own focus covers the browser build and a focus that moves away
 * without main hearing of it. The window counts as in front only while both agree. It is in
 * front until main answers, so a slow answer never starts the wall dark.
 */
export function observeWallFocus(onChange: (focused: boolean) => void): {
  isFocused: () => boolean
  dispose: () => void
} {
  let documentFocused = typeof document === 'undefined' || document.hasFocus()
  let mainFocused = true
  let reported = true

  const compute = (): boolean => {
    // E2E runners never have focus; every other spec expects the wall to animate there.
    if (window.opencoveApi?.meta?.isTest && !window.__opencovePixelWallRealFocus) {
      return true
    }
    return documentFocused && mainFocused
  }
  const sync = (): void => {
    const next = compute()
    if (next !== reported) {
      reported = next
      onChange(next)
    }
  }
  const onDocumentFocus = (): void => {
    documentFocused = document.hasFocus()
    sync()
  }

  window.addEventListener('focus', onDocumentFocus)
  window.addEventListener('blur', onDocumentFocus)

  const windowChrome = window.opencoveApi?.windowChrome
  let disposed = false
  // A change that lands while the first answer is in flight is newer than that answer.
  let hasChanged = false
  const unsubscribe = windowChrome?.onFocusChange?.(state => {
    hasChanged = true
    mainFocused = state.isFocused
    sync()
  })
  void windowChrome
    ?.getFocus?.()
    .then(state => {
      if (!disposed && !hasChanged) {
        mainFocused = state.isFocused
        sync()
      }
    })
    .catch(() => undefined)

  reported = compute()
  return {
    isFocused: () => reported,
    dispose: () => {
      disposed = true
      unsubscribe?.()
      window.removeEventListener('focus', onDocumentFocus)
      window.removeEventListener('blur', onDocumentFocus)
    },
  }
}
