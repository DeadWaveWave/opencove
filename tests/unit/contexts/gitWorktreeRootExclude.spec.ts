import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { worktreesRootExcludePattern } from '../../../src/contexts/worktree/infrastructure/git/GitWorktreeRootExclude'

describe('worktreesRootExcludePattern', () => {
  const repo = join('/', 'work', 'repo')

  it('anchors a root inside the working tree to the repository top level', () => {
    expect(worktreesRootExcludePattern(repo, join(repo, '.opencove', 'worktrees'))).toBe(
      '/.opencove/worktrees/',
    )
  })

  it('leaves a root outside the working tree, or the tree itself, alone', () => {
    expect(worktreesRootExcludePattern(repo, join('/', 'work', 'trees'))).toBeNull()
    expect(worktreesRootExcludePattern(repo, join('/', 'work', 'repo-trees'))).toBeNull()
    expect(worktreesRootExcludePattern(repo, repo)).toBeNull()
  })
})
