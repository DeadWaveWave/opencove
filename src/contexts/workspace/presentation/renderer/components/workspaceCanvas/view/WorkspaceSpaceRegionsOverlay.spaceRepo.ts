import React from 'react'
import type { GitHubPullRequestSummary, GitWorktreeInfo } from '@shared/contracts/dto'
import { usePublishSpaceRepoFacts, type SpaceRepoFacts } from '../../../store/useSpaceRepoStore'
import type { SpaceVisual } from '../types'
import { resolveGitStatusRepoKey } from './WorkspaceSpaceRegionsOverlay.gitStatus'
import {
  normalizeComparablePath,
  resolveClosestWorktree,
} from './WorkspaceSpaceRegionsOverlay.helpers'
import { toPullRequestKey } from './WorkspaceSpaceRegionsOverlay.pullRequests'

/** The checkout a Space works in, with what git and GitHub last said about it. */
interface SpaceRepo {
  worktree: GitWorktreeInfo | null
  isRootWorktree: boolean
  /** Not the project's own checkout, whose changes say nothing about one Space. */
  isItsOwn: boolean
  changedFileCount: number | null
  pullRequest: GitHubPullRequestSummary | null
}

type SpaceCheckout = Pick<SpaceVisual, 'directoryPath' | 'targetMountId'>

/** Looks up the checkout of a Space for its caption, and tells its card the same. */
export function useSpaceRepoLookup({
  spaceVisuals,
  worktrees,
  normalizedWorkspacePath,
  changedFilesByRepoKey,
  githubPullRequestsEnabled,
  pullRequestsByKey,
}: {
  spaceVisuals: readonly SpaceVisual[]
  worktrees: GitWorktreeInfo[]
  normalizedWorkspacePath: string
  changedFilesByRepoKey: ReadonlyMap<string, number | null>
  githubPullRequestsEnabled: boolean
  pullRequestsByKey: Readonly<Record<string, GitHubPullRequestSummary | null>>
}): (space: SpaceCheckout) => SpaceRepo {
  const lookUp = React.useCallback(
    ({ directoryPath, targetMountId }: SpaceCheckout): SpaceRepo => {
      const worktree = resolveClosestWorktree(worktrees, directoryPath)
      const normalizedWorktreePath = worktree ? normalizeComparablePath(worktree.path) : null
      const repoKey = resolveGitStatusRepoKey({
        normalizedDirectoryPath: normalizeComparablePath(directoryPath),
        normalizedWorkspacePath,
        normalizedWorktreePath,
      })
      const branch = worktree?.branch?.trim() ?? ''
      return {
        worktree,
        isRootWorktree: normalizedWorktreePath === normalizedWorkspacePath,
        isItsOwn: repoKey !== normalizedWorkspacePath,
        changedFileCount: changedFilesByRepoKey.get(repoKey) ?? null,
        pullRequest:
          githubPullRequestsEnabled && branch.length > 0
            ? (pullRequestsByKey[toPullRequestKey(targetMountId, branch)] ?? null)
            : null,
      }
    },
    [
      changedFilesByRepoKey,
      githubPullRequestsEnabled,
      normalizedWorkspacePath,
      pullRequestsByKey,
      worktrees,
    ],
  )
  const factsBySpaceId = React.useMemo(() => {
    const facts = new Map<string, SpaceRepoFacts>()
    spaceVisuals.forEach(space => {
      const { isItsOwn, changedFileCount, pullRequest } = lookUp(space)
      if (isItsOwn) {
        facts.set(space.id, {
          changedFiles: changedFileCount,
          pullRequest: pullRequest && {
            number: pullRequest.number,
            title: pullRequest.title,
            state: pullRequest.state,
            isDraft: pullRequest.isDraft,
          },
        })
      }
    })
    return facts
  }, [lookUp, spaceVisuals])
  usePublishSpaceRepoFacts(factsBySpaceId)
  return lookUp
}
