import { relative, isAbsolute } from 'node:path'
import {
  commitNodeMutation,
  type NodeControlAppStateStore,
} from '../../../../contexts/workspace/application'
import {
  computeSpaceDirectoryUpdate,
  resolveRootCanvasDirectory,
} from '../../../../contexts/space/application'
import type {
  GitWorktreeInfo,
  MountDto,
  RemoveGitWorktreeResult,
} from '../../../../shared/contracts/dto'
import { createAppError, OpenCoveAppError } from '../../../../shared/errors/appError'
import { shellWord } from '../../../../shared/utils/shellWord'

export type WorktreeSpaceBinding = {
  activeSpaceId: string | null
  spaceName: string
  previousSpaceName: string
}

function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path.length > 0 && !path.startsWith('..') && !isAbsolute(path)
}

/**
 * The worktree exists but no Space uses it: say so, and offer commands that adopt or inspect it,
 * never one that would create a second branch.
 */
function unboundWorktree(input: {
  reason: string
  projectId: string
  projectPath: string
  worktree: GitWorktreeInfo
}): OpenCoveAppError {
  const { worktree, projectId } = input
  const branch = worktree.branch?.trim() || null
  const adopt =
    branch && isInside(input.projectPath, worktree.path)
      ? [
          `opencove space create --name ${shellWord(branch)} --directory ${shellWord(worktree.path)} --project ${shellWord(projectId)}`,
        ]
      : []
  return createAppError('worktree.create_failed', {
    debugMessage: `${input.reason} The worktree exists at ${worktree.path}${branch ? ` on branch "${branch}"` : ''}; no Space uses it and the Space was not updated. Give it a Space to use it, or to remove it with worktree archive.`,
    details: {
      worktree,
      spaceUpdated: false,
      next: [...adopt, `opencove worktree list --project ${shellWord(projectId)}`],
    },
  })
}

/**
 * Binds the Space to the worktree Git just made. The Git work cannot be undone by a failed write,
 * so the Space change is rebased onto the state as it is now (compare-and-swap with bounded
 * replays) instead of failing on a concurrent canvas write. A Space that is gone, or that another
 * writer bound to a different directory meanwhile, is reported, never silently overwritten.
 */
export async function bindSpaceToWorktree(options: {
  store: NodeControlAppStateStore
  projectId: string
  /** The project folder as read before the Git work. */
  projectPath: string
  spaceId: string
  spaceName: string
  worktree: GitWorktreeInfo
  /** The Space's new name; null keeps the name it has when the write happens. */
  renameTo: string | null
  mounts: MountDto[]
}): Promise<WorktreeSpaceBinding> {
  const { worktree, projectId } = options
  const { projectPath } = options
  try {
    const { revision: _revision, ...binding } = await commitNodeMutation({
      store: options.store,
      plan: state => {
        const workspace = state.workspaces.find(item => item.id === projectId)
        const space = workspace?.spaces.find(item => item.id === options.spaceId)
        if (!workspace || !space) {
          throw unboundWorktree({
            reason: `Space "${options.spaceName}" was archived or removed while its worktree was created.`,
            projectId,
            projectPath,
            worktree,
          })
        }
        const directory = space.directoryPath.trim()
        if (directory && directory !== workspace.path && directory !== worktree.path) {
          throw unboundWorktree({
            reason: `Space "${space.name}" was bound to ${directory} while its worktree was created.`,
            projectId,
            projectPath,
            worktree,
          })
        }
        const spaceName = options.renameTo ?? space.name
        const update = computeSpaceDirectoryUpdate({
          rootDirectory: resolveRootCanvasDirectory({
            projectId,
            workspacePath: workspace.path,
            mounts: options.mounts,
          }),
          spaces: workspace.spaces,
          spaceId: space.id,
          directoryPath: worktree.path,
          // A worktree outside the mount root leaves the Space with no mount, so the stored state
          // is right when it is written, not only after the next repair.
          options: {
            ...(options.renameTo ? { renameSpaceTo: spaceName } : {}),
            mounts: options.mounts,
          },
        })!
        return {
          state: {
            ...state,
            workspaces: state.workspaces.map(item =>
              item.id === workspace.id ? { ...workspace, spaces: update.nextSpaces } : item,
            ),
          },
          value: {
            activeSpaceId: workspace.activeSpaceId,
            spaceName,
            previousSpaceName: space.name,
          },
        }
      },
    })
    return binding
  } catch (error) {
    if (error instanceof OpenCoveAppError && error.code === 'worktree.create_failed') {
      throw error
    }
    const reason =
      (error instanceof OpenCoveAppError ? error.debugMessage : undefined) ??
      (error instanceof Error ? error.message : String(error))
    throw unboundWorktree({
      reason: `The Space could not be updated (${reason.replace(/\.$/, '')}).`,
      projectId,
      projectPath,
      worktree,
    })
  }
}

/** Git removed the worktree but the Space could not follow: say what was removed and what not. */
function unboundArchive(input: {
  reason: string
  projectId: string
  worktreePath: string
  removed: RemoveGitWorktreeResult | null
}): OpenCoveAppError {
  const branch = input.removed?.deletedBranchName
  return createAppError('worktree.remove_failed', {
    debugMessage: `Removed the worktree ${input.worktreePath}${branch ? ` and branch "${branch}"` : ''}, but ${input.reason} Nothing else was changed.`,
    details: {
      removed: input.removed,
      spaceUpdated: false,
      next: [`opencove worktree list --project ${shellWord(input.projectId)}`],
    },
  })
}

/**
 * Points the Space back at the project folder after Git removed its worktree. Like the binding
 * above, the write is rebased onto concurrent canvas writes (compare-and-swap with bounded
 * replays); a Space that is gone or now uses another folder is reported, never overwritten.
 */
export async function unbindSpaceFromWorktree(options: {
  store: NodeControlAppStateStore
  projectId: string
  spaceId: string
  spaceName: string
  worktreePath: string
  removed: RemoveGitWorktreeResult | null
}): Promise<{ activeSpaceId: string | null; spaceDirectoryPath: string }> {
  const { projectId, worktreePath, removed } = options
  const fail = (reason: string) => unboundArchive({ reason, projectId, worktreePath, removed })
  try {
    const { revision: _revision, ...result } = await commitNodeMutation({
      store: options.store,
      plan: state => {
        const workspace = state.workspaces.find(item => item.id === projectId)
        const space = workspace?.spaces.find(item => item.id === options.spaceId)
        if (!workspace || !space) {
          throw fail(
            `Space "${options.spaceName}" was archived or removed meanwhile, so no Space was updated.`,
          )
        }
        const value = { activeSpaceId: workspace.activeSpaceId, spaceDirectoryPath: workspace.path }
        const directory = space.directoryPath.trim()
        if (!directory || directory === workspace.path) {
          // Already on the project folder (another writer made the same change): nothing to write.
          return { state, value, unchanged: true }
        }
        if (directory !== worktreePath) {
          throw fail(`Space "${space.name}" was bound to ${directory} meanwhile and keeps it.`)
        }
        const update = computeSpaceDirectoryUpdate({
          // The Space has a directory of its own here, so that of the root canvas is not asked for.
          rootDirectory: null,
          spaces: workspace.spaces,
          spaceId: space.id,
          directoryPath: workspace.path,
        })!
        return {
          state: {
            ...state,
            workspaces: state.workspaces.map(item =>
              item.id === workspace.id ? { ...workspace, spaces: update.nextSpaces } : item,
            ),
          },
          value,
        }
      },
    })
    return result
  } catch (error) {
    if (error instanceof OpenCoveAppError && error.code === 'worktree.remove_failed') {
      throw error
    }
    const reason =
      (error instanceof OpenCoveAppError ? error.debugMessage : undefined) ??
      (error instanceof Error ? error.message : String(error))
    throw fail(`the Space could not be updated (${reason.replace(/\.$/, '')}).`)
  }
}
