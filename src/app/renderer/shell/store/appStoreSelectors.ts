import { shallow } from 'zustand/shallow'
import { useStoreWithEqualityFn } from 'zustand/traditional'
import { useAppStore, type AppStoreState } from './useAppStore'

type WorkspaceState = AppStoreState['workspaces'][number]

/**
 * A subscription that renders its component only when `isEqual` says the selection changed. The
 * store holds every workspace's document, so a component that shows a part of it selects that
 * part (a primitive, a small tuple, a derived value with a structural comparison) and not the
 * documents: a canvas write then reaches only what displays it.
 */
export function useAppStoreSelection<T>(
  selector: (state: AppStoreState) => T,
  isEqual: (left: T, right: T) => boolean = Object.is,
): T {
  return useStoreWithEqualityFn(useAppStore, selector, isEqual)
}

const NOT_SUBSCRIBED = Symbol('not subscribed')

/**
 * The selection while `isActive`, and `inactiveValue` (a constant) while not: a surface that is
 * closed neither shows nor renders for the documents it will show once it opens.
 */
export function useAppStoreWhileActive<T>(
  isActive: boolean,
  selector: (state: AppStoreState) => T,
  inactiveValue: T,
): T {
  const selection = useAppStoreSelection<T | typeof NOT_SUBSCRIBED>(state =>
    isActive ? selector(state) : NOT_SUBSCRIBED,
  )
  return selection === NOT_SUBSCRIBED ? inactiveValue : selection
}

export function findActiveWorkspace(state: AppStoreState): WorkspaceState | null {
  return state.workspaces.find(workspace => workspace.id === state.activeWorkspaceId) ?? null
}

/** No project to show, which means there is none: the store always shows one while it has any. */
export function selectIsFirstRun(state: AppStoreState): boolean {
  return findActiveWorkspace(state) === null
}

export function selectWorkspaceIds(state: AppStoreState): string[] {
  return state.workspaces.map(workspace => workspace.id)
}

export function selectActiveWorkspaceName(state: AppStoreState): string | null {
  return findActiveWorkspace(state)?.name ?? null
}

export function selectActiveWorkspacePath(state: AppStoreState): string | null {
  return findActiveWorkspace(state)?.path ?? null
}

/** What the canvas host needs of the shown workspace: configuration, never the document. */
export type ActiveWorkspaceTarget = Pick<
  WorkspaceState,
  'id' | 'path' | 'environmentVariables' | 'worktreesRoot' | 'activeSpaceId'
>

export function selectActiveWorkspaceTarget(state: AppStoreState): ActiveWorkspaceTarget | null {
  const workspace = findActiveWorkspace(state)
  return workspace
    ? {
        id: workspace.id,
        path: workspace.path,
        environmentVariables: workspace.environmentVariables,
        worktreesRoot: workspace.worktreesRoot,
        activeSpaceId: workspace.activeSpaceId,
      }
    : null
}

export function useActiveWorkspaceTarget(): ActiveWorkspaceTarget | null {
  return useAppStoreSelection(selectActiveWorkspaceTarget, shallow)
}
