import { useCallback, useRef } from 'react'

/**
 * The click that ends a marquee or a pane drag must not clear the selection it just made. The
 * one-shot memory is private to this hook (#647 S9); callers get its two operations only.
 */
export function useIgnoredPaneClick(): {
  queueIgnoreNextPaneClick: () => void
  /** Whether a click was queued; it clears the queue as it answers. */
  consumeIgnoredPaneClick: () => boolean
} {
  const ignoreNextPaneClickRef = useRef(false)

  const queueIgnoreNextPaneClick = useCallback(() => {
    ignoreNextPaneClickRef.current = true
    window.setTimeout(() => {
      ignoreNextPaneClickRef.current = false
    }, 0)
  }, [])

  const consumeIgnoredPaneClick = useCallback((): boolean => {
    const wasQueued = ignoreNextPaneClickRef.current
    ignoreNextPaneClickRef.current = false
    return wasQueued
  }, [])

  return { queueIgnoreNextPaneClick, consumeIgnoredPaneClick }
}
