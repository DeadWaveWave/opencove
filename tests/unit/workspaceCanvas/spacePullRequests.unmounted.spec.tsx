import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  toPullRequestKey,
  useWorkspaceSpacePullRequests,
} from '@/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceRegionsOverlay.pullRequests'
import type { SpaceVisual } from '@/contexts/workspace/presentation/renderer/components/workspaceCanvas/types'
import type { GitHubPullRequestSummary } from '@shared/contracts/dto'

const summary = (number: number) => ({ number, title: `PR ${number}` }) as GitHubPullRequestSummary
const visual = (id: string, directoryPath: string, targetMountId: string | null): SpaceVisual => ({
  id,
  name: id,
  directoryPath,
  targetMountId,
  parentSpaceId: null,
  boundary: null,
  sortOrder: 0,
  labelColor: null,
  rect: { x: 0, y: 0, width: 100, height: 100 },
  hasExplicitRect: true,
})
const worktree = (path: string, branch: string) => ({ path, head: null, branch })

const invoke = vi.fn()
const resolvePullRequests = vi.fn()
beforeEach(() => {
  invoke.mockResolvedValue({ pullRequestsByBranch: { mounted: summary(1) } })
  resolvePullRequests.mockResolvedValue({ pullRequestsByBranch: { outside: summary(2) } })
  vi.stubGlobal('opencoveApi', {
    controlSurface: { invoke },
    integration: { github: { resolvePullRequests } },
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

// Today's mount repair leaves a Space without a mount whenever its folder is outside every local
// mount, so its branch can only be looked up by repository path.
it('looks up the branch of a Space outside every mount by repository path', async () => {
  const spaceVisuals = [
    visual('in-mount', '/repo/trees/mounted', 'mount-1'),
    visual('outside', '/repo/trees/outside', null),
  ]
  const worktrees = [
    worktree('/repo/trees/mounted', 'mounted'),
    worktree('/repo/trees/outside', 'outside'),
  ]
  const selectedSpaceIdSet = new Set<string>()
  const { result, unmount } = renderHook(() =>
    useWorkspaceSpacePullRequests({
      githubPullRequestsEnabled: true,
      spaceVisuals,
      worktrees,
      normalizedWorkspacePath: '/repo',
      selectedSpaceIdSet,
      openExplorerSpaceId: null,
      worktreeRepoRootPath: '/repo',
    }),
  )
  await waitFor(() =>
    expect(result.current).toEqual({
      [toPullRequestKey('mount-1', 'mounted')]: summary(1),
      [toPullRequestKey(null, 'outside')]: summary(2),
    }),
  )
  expect(resolvePullRequests).toHaveBeenCalledExactlyOnceWith({
    repoPath: '/repo',
    branches: ['outside'],
  })
  expect(invoke).toHaveBeenCalledExactlyOnceWith({
    kind: 'query',
    id: 'integration.github.resolvePullRequestsInMount',
    payload: { mountId: 'mount-1', branches: ['mounted'] },
  })
  unmount()
})
