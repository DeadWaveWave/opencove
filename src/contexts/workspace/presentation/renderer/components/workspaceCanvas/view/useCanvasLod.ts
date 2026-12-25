import { useCallback, useSyncExternalStore, type RefObject } from 'react'
import { WINDOW_LOD_ATTRIBUTE, type WindowLod } from './canvasLod'
import { SPACE_VISUAL_SCALE_EVENT } from './spaceVisualScale'

/**
 * What expanded windows are drawn as, read from the canvas root, where useSpaceVisualScale writes
 * it. Components re-render only when the level steps, never on the zoom steps in between.
 */
export function useWindowLod(scopeRef: RefObject<HTMLDivElement | null>): WindowLod {
  return useSyncExternalStore(
    useCallback(
      (onChange: () => void) => {
        const scope = scopeRef.current
        scope?.addEventListener(SPACE_VISUAL_SCALE_EVENT, onChange)
        return () => scope?.removeEventListener(SPACE_VISUAL_SCALE_EVENT, onChange)
      },
      [scopeRef],
    ),
    () =>
      (scopeRef.current?.getAttribute(WINDOW_LOD_ATTRIBUTE) as WindowLod | null | undefined) ??
      'live',
    () => 'live',
  )
}
