import {
  useViewportSpaceStore,
  type WorkspaceState,
} from '@contexts/workspace/presentation/renderer'
import { resolveRootSpaceId } from '../utils/sidebarTree'

/**
 * The Space in the middle of the view, as lists show it: the outermost one. Lists mark this one and
 * not the Space picked last, which you may have left long ago.
 */
export function useRootSpaceIdInView(workspace: WorkspaceState | null): string | null {
  const spaceId = useViewportSpaceStore(state =>
    workspace ? (state.spaceIdByWorkspace[workspace.id] ?? null) : null,
  )
  const spaceById = new Map(workspace?.spaces.map(space => [space.id, space] as const))
  const space = spaceId === null ? undefined : spaceById.get(spaceId)
  return space ? resolveRootSpaceId(space, spaceById) : null
}
