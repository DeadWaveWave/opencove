import { useMemo, useRef, type MouseEvent } from 'react'

/** The Space drag treats a shorter movement as a click (useSpaceDrag). */
const PRESS_RADIUS_PX = 6

/**
 * Tells a press from the end of a drag on something that does both: the browser sends a click after
 * a drag too when the element followed the pointer. A click with Shift, Command or Control changes
 * the selection (useSpaceDrag), so it is no press either.
 */
export function usePressOrDrag(): {
  start: (event: MouseEvent) => void
  isPress: (event: MouseEvent) => boolean
} {
  const origin = useRef<{ x: number; y: number } | null>(null)
  return useMemo(
    () => ({
      start: event => {
        origin.current = { x: event.clientX, y: event.clientY }
      },
      isPress: event => {
        const from = origin.current
        origin.current = null
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
          return false
        }
        // A click from the keyboard has no pointer and is always a press.
        return (
          from === null ||
          event.detail === 0 ||
          Math.hypot(event.clientX - from.x, event.clientY - from.y) <= PRESS_RADIUS_PX
        )
      },
    }),
    [],
  )
}
