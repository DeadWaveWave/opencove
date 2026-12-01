import { useAgentsNeedingYou } from '../store/useAgentAttentionStore'
import { useAppStoreSelection } from '../store/appStoreSelectors'
import type { AppStoreState } from '../store/useAppStore'
import { sidebarSignature } from '../utils/sidebarAgents'
import { buildSpaceMinimap, type SpaceMinimapModel } from '../utils/spaceMinimap'
import { isDeepEqual } from '../utils/isDeepEqual'

/**
 * The workspaces the sidebar builds its tree from. The array is the store's, kept as it was while
 * `sidebarSignature` says nothing the sidebar shows has changed, so the sidebar renders for what
 * it shows and not for every document write. Its Spaces' minimaps read the documents themselves.
 */
export function useSidebarWorkspaces(): AppStoreState['workspaces'] {
  const needsYou = useAgentsNeedingYou()
  return useAppStoreSelection(
    state => ({
      workspaces: state.workspaces,
      signature: sidebarSignature(state.workspaces, needsYou),
    }),
    (left, right) => left.signature === right.signature,
  ).workspaces
}

/** A Space's minimap, compared by value: it renders when a window it draws changed. */
export function useSpaceMinimap(
  workspaceId: string,
  spaceId: string | null,
): SpaceMinimapModel | null {
  const needsYou = useAgentsNeedingYou()
  return useAppStoreSelection(state => {
    const workspace = state.workspaces.find(candidate => candidate.id === workspaceId)
    const space = spaceId ? workspace?.spaces.find(candidate => candidate.id === spaceId) : null
    return workspace && space ? buildSpaceMinimap(workspace, space, needsYou) : null
  }, isDeepEqual)
}
