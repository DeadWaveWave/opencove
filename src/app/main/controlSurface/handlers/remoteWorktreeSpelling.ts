import type { ResolveMountTargetResult } from '../../../../shared/contracts/dto'
import { isPathWithinRoot, rebaseAliasOntoRoot } from '../../../../shared/utils/mountPathScope'
import type { WorkerTopologyStore } from '../topology/topologyStore'

/**
 * Git answers with real paths. For a mount on another Worker the canvas keeps a worktree's path as
 * the Space directory, so it is written the way the mount is; a worktree outside the root stays as
 * Git wrote it, and so does every path when the Worker cannot say the root's real path.
 *
 * A local worktree keeps Git's spelling: creating and archiving a local worktree Space compare that
 * path as text with the approved and the saved one, so both sides have to change together (#995).
 */
export async function spellRemoteWorktrees<Worktree extends { path: string }>(
  topology: Pick<WorkerTopologyStore, 'checkMountCanonicalRoot'>,
  target: ResolveMountTargetResult,
  worktrees: Worktree[],
): Promise<Worktree[]> {
  if (worktrees.every(({ path }) => isPathWithinRoot(target.rootPath, path))) {
    return worktrees
  }
  const canonicalRootPath = await topology.checkMountCanonicalRoot(target)
  return worktrees.map(worktree =>
    isPathWithinRoot(target.rootPath, worktree.path)
      ? worktree
      : {
          ...worktree,
          path:
            rebaseAliasOntoRoot({ rootPath: target.rootPath, canonicalRootPath }, worktree.path) ??
            worktree.path,
        },
  )
}
