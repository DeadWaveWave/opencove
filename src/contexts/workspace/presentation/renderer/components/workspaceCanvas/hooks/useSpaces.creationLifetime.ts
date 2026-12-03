import { useMemo, useRef } from 'react'
import { useCanvasShown } from '../../../store/canvasStoreContext'

/**
 * Whether the canvas that started a Space creation is still the one it asks for, after the mount
 * lookup it awaits: the canvas session is shown (`useCanvasShown`, which a switch and a round trip
 * both end) and the project is still the workspace and the path the creation started with; the
 * mount lookup and the working directory are resolved from them. The function belongs to the pair
 * it was made for and is false once either changes, as the guard it replaces was keyed on both.
 */
export function useSpaceCreationLifetime(
  workspaceId: string,
  workspacePath: string,
): () => boolean {
  const shown = useCanvasShown()
  const latest = useRef({ workspaceId, workspacePath })
  latest.current = { workspaceId, workspacePath }
  return useMemo(
    () => () =>
      shown() &&
      latest.current.workspaceId === workspaceId &&
      latest.current.workspacePath === workspacePath,
    [shown, workspaceId, workspacePath],
  )
}
