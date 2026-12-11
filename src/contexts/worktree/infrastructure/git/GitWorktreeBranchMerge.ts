import { getGitDefaultBranch } from './GitWorktreeDefaultBranch'
import { runGit } from './GitWorktreeService.shared'

/**
 * Whether every commit of `branch` is reachable from the repository's default branch. Null when
 * Git cannot decide (no default branch, unknown refs): callers must not treat that as merged.
 */
export async function isGitBranchMergedIntoDefault({
  repoPath,
  branch,
}: {
  repoPath: string
  branch: string
}): Promise<boolean | null> {
  const defaultBranch = await getGitDefaultBranch({ repoPath }).catch(() => null)
  if (!defaultBranch) {
    return null
  }
  const result = await runGit(
    ['merge-base', '--is-ancestor', `refs/heads/${branch}`, defaultBranch],
    repoPath,
    { intent: 'observation' },
  )
  return result.exitCode === 0 ? true : result.exitCode === 1 ? false : null
}
