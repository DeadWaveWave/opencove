import { useEffect } from 'react'
import { create } from 'zustand'
import { shallow } from 'zustand/shallow'
import type { GitHubPullRequestSummary } from '@shared/contracts/dto'

/** What git and GitHub say about the checkout that a Space has to itself. */
export interface SpaceRepoFacts {
  /** Files with changes that nobody committed; null where git has not said. */
  changedFiles: number | null
  /** Of its branch, while pull requests are on in Settings; null when there is none. */
  pullRequest: Pick<GitHubPullRequestSummary, 'number' | 'title' | 'state' | 'isDraft'> | null
}

/**
 * The same by Space id, for the card that stands for a Space. The Space captions own the polling
 * and publish what they show, so a card asks nobody again. Runtime only: never persisted or synced.
 */
interface SpaceRepoState {
  bySpaceId: Readonly<Record<string, SpaceRepoFacts>>
}

const UNKNOWN: SpaceRepoFacts = { changedFiles: null, pullRequest: null }

const useSpaceRepoStore = create<SpaceRepoState>(() => ({ bySpaceId: {} }))

const isSame = (a: SpaceRepoFacts | undefined, b: SpaceRepoFacts): a is SpaceRepoFacts =>
  a?.changedFiles === b.changedFiles && shallow(a.pullRequest, b.pullRequest)

/** Publishes while the canvas is mounted. What a Space already had stays the same object. */
export function usePublishSpaceRepoFacts(next: ReadonlyMap<string, SpaceRepoFacts>): void {
  useEffect(() => {
    useSpaceRepoStore.setState(({ bySpaceId }) => ({
      bySpaceId: Object.fromEntries(
        [...next].map(([id, facts]) => {
          const last = bySpaceId[id]
          return [id, isSame(last, facts) ? last : facts]
        }),
      ),
    }))
  }, [next])
  useEffect(() => () => useSpaceRepoStore.setState({ bySpaceId: {} }), [])
}

export function useSpaceRepoFacts(spaceId: string): SpaceRepoFacts {
  return useSpaceRepoStore(state => state.bySpaceId[spaceId] ?? UNKNOWN)
}
