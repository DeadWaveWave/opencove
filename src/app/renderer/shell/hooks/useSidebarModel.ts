import { useAppStoreSelection } from '../store/appStoreSelectors'
import type { AppStoreState } from '../store/useAppStore'
import { sidebarSignature } from '../utils/sidebarAgents'

/**
 * The workspaces the sidebar builds its tree from. The array is the store's, kept as it was while
 * `sidebarSignature` says nothing the sidebar shows has changed, so the sidebar renders for what
 * it shows and not for every document write.
 */
export function useSidebarWorkspaces(): AppStoreState['workspaces'] {
  return useAppStoreSelection(
    state => ({ workspaces: state.workspaces, signature: sidebarSignature(state.workspaces) }),
    (left, right) => left.signature === right.signature,
  ).workspaces
}
