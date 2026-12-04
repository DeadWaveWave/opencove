import { toFileUri } from '@contexts/filesystem/domain'
import type {
  CreateGitWorktreeInput,
  CreateGitWorktreeResult,
  GetGitDefaultBranchInput,
  GetGitDefaultBranchResult,
  GetGitStatusSummaryInput,
  GetGitStatusSummaryResult,
  ListGitBranchesInput,
  ListGitBranchesResult,
  ListGitWorktreesInput,
  ListGitWorktreesResult,
  ListMountsResult,
  RemoveGitWorktreeInput,
  RemoveGitWorktreeResult,
  RenameGitBranchInput,
  SuggestWorktreeNamesInput,
  SuggestWorktreeNamesResult,
} from '@shared/contracts/dto'

type WorktreeApiClient = Window['opencoveApi']['worktree']

function resolveControlSurfaceInvoke(): ((request: unknown) => Promise<unknown>) | null {
  const invoke = (window as unknown as { opencoveApi?: { controlSurface?: { invoke?: unknown } } })
    .opencoveApi?.controlSurface?.invoke

  return typeof invoke === 'function' ? (invoke as (request: unknown) => Promise<unknown>) : null
}

export function resolveGitWorktreeApiForMount(mountId: string | null): WorktreeApiClient | null {
  const controlSurfaceInvoke = resolveControlSurfaceInvoke()

  if (mountId && controlSurfaceInvoke) {
    return {
      listBranches: async (_payload: ListGitBranchesInput): Promise<ListGitBranchesResult> =>
        await window.opencoveApi.controlSurface.invoke({
          kind: 'query',
          id: 'gitWorktree.listBranchesInMount',
          payload: { mountId },
        }),
      listWorktrees: async (_payload: ListGitWorktreesInput): Promise<ListGitWorktreesResult> =>
        await window.opencoveApi.controlSurface.invoke({
          kind: 'query',
          id: 'gitWorktree.listWorktreesInMount',
          payload: { mountId },
        }),
      statusSummary: async (
        payload: GetGitStatusSummaryInput,
      ): Promise<GetGitStatusSummaryResult> =>
        await window.opencoveApi.controlSurface.invoke({
          kind: 'query',
          id: 'gitWorktree.statusSummaryInMount',
          payload: { mountId, uri: toFileUri(payload.repoPath) },
        }),
      getDefaultBranch: async (
        _payload: GetGitDefaultBranchInput,
      ): Promise<GetGitDefaultBranchResult> =>
        await window.opencoveApi.controlSurface.invoke({
          kind: 'query',
          id: 'gitWorktree.getDefaultBranchInMount',
          payload: { mountId },
        }),
      create: async (payload: CreateGitWorktreeInput): Promise<CreateGitWorktreeResult> =>
        await window.opencoveApi.controlSurface.invoke({
          kind: 'command',
          id: 'gitWorktree.createInMount',
          payload: {
            mountId,
            worktreesRootUri: toFileUri(payload.worktreesRoot),
            branchMode: payload.branchMode,
          },
        }),
      remove: async (payload: RemoveGitWorktreeInput): Promise<RemoveGitWorktreeResult> =>
        await window.opencoveApi.controlSurface.invoke({
          kind: 'command',
          id: 'gitWorktree.removeInMount',
          payload: {
            mountId,
            worktreeUri: toFileUri(payload.worktreePath),
            force: payload.force,
            deleteBranch: payload.deleteBranch,
          },
        }),
      renameBranch: async (payload: RenameGitBranchInput): Promise<void> => {
        await window.opencoveApi.controlSurface.invoke({
          kind: 'command',
          id: 'gitWorktree.renameBranchInMount',
          payload: {
            mountId,
            worktreeUri: toFileUri(payload.worktreePath),
            currentName: payload.currentName,
            nextName: payload.nextName,
          },
        })
      },
      // Keep AI naming suggestions local (runs via opencode/CLI on the desktop).
      suggestNames: async (
        payload: SuggestWorktreeNamesInput,
      ): Promise<SuggestWorktreeNamesResult> =>
        await window.opencoveApi.worktree.suggestNames(payload),
    }
  }

  return window.opencoveApi?.worktree ?? null
}

/** How long a window waits for the project's mounts before it carries on without them. */
export const LIST_PROJECT_MOUNTS_TIMEOUT_MS = 3_000

/**
 * The project's mounts, or null when the control surface does not answer: it is absent, it fails, or
 * it does not answer within `LIST_PROJECT_MOUNTS_TIMEOUT_MS`. "No answer" decides nothing.
 */
export async function listProjectMountsForWorktree(
  workspaceId: string,
): Promise<ListMountsResult['mounts'] | null> {
  const invoke = resolveControlSurfaceInvoke()
  if (!invoke) {
    return null
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      invoke({ kind: 'query', id: 'mount.list', payload: { projectId: workspaceId } }),
      new Promise<null>(resolve => {
        timer = setTimeout(() => resolve(null), LIST_PROJECT_MOUNTS_TIMEOUT_MS)
      }),
    ])
    return result ? (result as ListMountsResult).mounts : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
