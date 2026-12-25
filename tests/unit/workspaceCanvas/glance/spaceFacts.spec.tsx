import { act, render, renderHook, waitFor } from '@testing-library/react'
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SpaceCard } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/spaceCards'
import {
  useSpaceFacts,
  type SpaceFacts,
} from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/spaceFacts'
import type { SpaceVisual } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/types'
import { WorkspaceSpaceRegionsOverlay } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceRegionsOverlay'
import { useAppStore } from '../../../../src/app/renderer/shell/store/useAppStore'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../../support/canvasCommandsHarness'
import { CanvasStoreTestProvider } from '../../../support/canvasStoreTestHarness'

vi.mock('@xyflow/react', () => ({
  ViewportPortal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useReactFlow: () => ({ getZoom: () => 1 }),
}))

const card = (over: Partial<SpaceCard> = {}): SpaceCard => ({
  id: 'own',
  name: 'own',
  labelColor: null,
  rect: { x: 0, y: 0, width: 100, height: 100 },
  state: 'idle',
  agents: [],
  windows: [],
  terminals: [],
  counts: [],
  tasks: { done: 0, open: 0, toReview: 0 },
  ...over,
})

describe('what a Space card says beside its windows', () => {
  it('is the same object while the card is drawn again', () => {
    const tasks = { done: 1, open: 2, toReview: 1 }
    const { result, rerender } = renderHook(() =>
      useSpaceFacts(card({ tasks: { ...tasks } }), 'feat/x'),
    )
    const before = result.current
    expect(before).toEqual({
      branch: 'feat/x',
      changedFiles: null,
      pullRequest: null,
      tasks,
    } satisfies SpaceFacts)
    rerender()
    expect(result.current).toBe(before)
  })
})

describe('what git says about a Space', () => {
  const space = (id: string, directoryPath: string): SpaceVisual => ({
    id,
    name: id,
    directoryPath,
    targetMountId: null,
    parentSpaceId: null,
    boundary: null,
    sortOrder: 0,
    labelColor: null,
    rect: { x: 0, y: 0, width: 200, height: 160 },
    hasExplicitRect: true,
  })
  const pullRequest = {
    ref: { providerId: 'github', kind: 'pull_request', id: '42', url: null },
    number: 42,
    title: 'Export as SVG',
    state: 'open',
    isDraft: true,
    authorLogin: null,
    updatedAt: null,
    baseRefName: 'main',
    headRefName: 'feat/export',
  }
  const settings = useAppStore.getState().agentSettings

  beforeEach(() => {
    const worktrees = [
      { path: '/repo', head: 'aaaaaaa', branch: 'main' },
      { path: '/trees/export', head: 'bbbbbbb', branch: 'feat/export' },
    ]
    const changed: Record<string, number> = { '/repo': 9, '/trees/export': 3, '/elsewhere': 5 }
    Object.assign(window, {
      opencoveApi: {
        worktree: {
          listWorktrees: async () => ({ worktrees }),
          statusSummary: async ({ repoPath }: { repoPath: string }) => ({
            changedFileCount: changed[repoPath],
          }),
        },
        integration: {
          github: {
            resolvePullRequests: async () => ({
              pullRequestsByBranch: { 'feat/export': { ...pullRequest } },
            }),
          },
        },
      },
    })
    useAppStore.setState({ agentSettings: { ...settings, githubPullRequestsEnabled: true } })
  })
  afterEach(() => {
    useAppStore.setState({ agentSettings: settings })
    delete (window as { opencoveApi?: unknown }).opencoveApi
  })

  it('is what its caption says, and nothing for a Space in the project’s own checkout', async () => {
    const facts: Record<string, SpaceFacts> = {}
    const Probe = ({ id }: { id: string }) => {
      facts[id] = useSpaceFacts(card({ id }), null)
      return null
    }
    const { unmount } = render(
      <CanvasStoreTestProvider>
        <CanvasCommandsProvider commands={createCanvasCommandsStub()}>
          <WorkspaceSpaceRegionsOverlay
            workspacePath="/repo"
            spaceVisuals={[
              space('own', '/trees/export'),
              space('shared', '/repo'),
              space('other', '/elsewhere'),
            ]}
            spaceFramePreview={null}
            openExplorerSpaceId={null}
          />
        </CanvasCommandsProvider>
      </CanvasStoreTestProvider>,
    )
    render(['own', 'shared', 'other'].map(id => <Probe key={id} id={id} />))
    await waitFor(() =>
      expect(facts.own).toMatchObject({
        changedFiles: 3,
        pullRequest: { number: 42, title: 'Export as SVG', state: 'open', isDraft: true },
      }),
    )
    expect(facts.other).toMatchObject({ changedFiles: 5, pullRequest: null })
    expect(facts.shared).toMatchObject({ changedFiles: null, pullRequest: null })
    // It is known for as long as the canvas shows it.
    act(() => unmount())
    expect(facts.own).toMatchObject({ changedFiles: null, pullRequest: null })
  })
})
