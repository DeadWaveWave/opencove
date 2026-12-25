import { useMemo } from 'react'
import { useSpaceRepoFacts, type SpaceRepoFacts } from '../../../store/useSpaceRepoStore'
import type { SpaceCard } from './spaceCards'

/** What the card of a Space can say about the work in it, beside the windows and their `counts`. */
export interface SpaceFacts extends SpaceRepoFacts {
  /** Null for a Space in the project's own checkout. */
  branch: string | null
  tasks: SpaceCard['tasks']
}

/** The same object until one of the facts changes. */
export function useSpaceFacts(
  { id, tasks: { done, open, toReview } }: Pick<SpaceCard, 'id' | 'tasks'>,
  branch: string | null,
): SpaceFacts {
  const { changedFiles, pullRequest } = useSpaceRepoFacts(id)
  return useMemo(
    () => ({ branch, changedFiles, pullRequest, tasks: { done, open, toReview } }),
    [branch, changedFiles, done, open, pullRequest, toReview],
  )
}
