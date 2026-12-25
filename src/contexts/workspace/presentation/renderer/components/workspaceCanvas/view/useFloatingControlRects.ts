import { useEffect, useState, type RefObject } from 'react'
import type { ScreenRect } from './edgeBeacons'

const NONE: readonly ScreenRect[] = []

/**
 * Where the canvas's floating controls are, in canvas screen px, while `enabled`. Measured when one
 * of them changes size, never per frame: the camera moves the windows, not the controls.
 */
export function useFloatingControlRects(
  canvasRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
): readonly ScreenRect[] {
  const [rects, setRects] = useState(NONE)
  useEffect(() => {
    const chrome = canvasRef.current?.parentElement?.querySelector('.workspace-canvas-chrome')
    if (!enabled || !chrome || typeof ResizeObserver === 'undefined') {
      return
    }
    const measure = (): void => {
      const origin = chrome.getBoundingClientRect()
      setRects(
        [...chrome.children]
          .map(child => child.getBoundingClientRect())
          .filter(rect => rect.width > 0 && rect.height > 0)
          .map(rect => ({
            x: rect.x - origin.x,
            y: rect.y - origin.y,
            width: rect.width,
            height: rect.height,
          })),
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(chrome)
    for (const child of chrome.children) {
      observer.observe(child)
    }
    return () => observer.disconnect()
  }, [canvasRef, enabled])
  return enabled ? rects : NONE
}
