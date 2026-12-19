import type { AppStoreState } from '../shell/store/useAppStore'

/**
 * The slice of the app store that context presentation may read and write. The store is the
 * app shell's presentation-state owner; contexts reach it only through this port, which the shell
 * binds once at store creation. Workspace documents are not part of it: they are written through
 * the workspace document commands only (ARCHITECTURE.md, Workspace store writers).
 */
export type AppStatePortState = Pick<
  AppStoreState,
  | 'activeWorkspaceId'
  | 'agentSettings'
  // @compat managed-claude-worker-support
  | 'managedClaudeCompatibilityNotice'
  | 'persistNotice'
  | 'setActiveWorkspaceId'
  | 'setAgentSettings'
  | 'setFocusRequest'
  | 'setIsSettingsOpen'
  | 'setSettingsOpenPageId'
>

// @compat managed-claude-worker-support
export type AppStatePortUpdate = Partial<
  Pick<AppStatePortState, 'managedClaudeCompatibilityNotice' | 'persistNotice'>
>

export interface AppStatePortStore {
  <T>(selector: (state: AppStatePortState) => T): T
  getState(): AppStatePortState
  setState(update: (state: AppStatePortState) => AppStatePortUpdate): void
}

let boundStore: AppStatePortStore | null = null

export function bindAppStatePort(store: AppStatePortStore): void {
  boundStore = store
}

function requireStore(): AppStatePortStore {
  if (!boundStore) {
    throw new Error('The app state port is not bound; the app shell binds it with the store.')
  }
  return boundStore
}

export const useAppState = Object.assign(
  <T>(selector: (state: AppStatePortState) => T): T => requireStore()(selector),
  {
    getState: (): AppStatePortState => requireStore().getState(),
    setState: (update: (state: AppStatePortState) => AppStatePortUpdate): void =>
      requireStore().setState(update),
  },
)
