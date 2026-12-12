import type { CommandContext } from '../core/command'
import type { ListSpacesResult, ListWorktreesResult } from '../../../shared/contracts/dto'
import { comparablePath } from './spaceGit'
import { projectForRead } from './tree'

/**
 * worktree list with the Spaces whose folder is each worktree. A Space without a folder of its own
 * uses the project folder, so the main checkout lists it.
 */
export async function listWorktrees(ctx: CommandContext) {
  const projectId = await projectForRead(ctx, 'worktree list')
  const [listed, spaces] = (await Promise.all([
    ctx.invoke('worktree.list', { projectId }),
    ctx.invoke('space.list', { projectId }),
  ])) as [ListWorktreesResult, ListSpacesResult]
  if (!Array.isArray(listed.worktrees)) {
    return listed
  }
  const folder = (directory: string) => comparablePath(directory.trim() || listed.repoPath || '')
  return {
    ...listed,
    worktrees: listed.worktrees.map(worktree => ({
      ...worktree,
      spaces: (spaces.spaces ?? [])
        .filter(space => folder(space.directoryPath ?? '') === comparablePath(worktree.path))
        .map(space => ({ id: space.id, name: space.name })),
    })),
  }
}
