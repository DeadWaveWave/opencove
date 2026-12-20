import type { GitWorktreePort } from '../../application/ports'
import {
  createGitWorktree,
  getGitStatusSummary,
  getGitGraph,
  listGitBranches,
  listGitWorktrees,
  removeGitWorktree,
  renameGitBranch,
} from './GitWorktreeService'
import { getGitDefaultBranch } from './GitWorktreeDefaultBranch'
import { suggestWorktreeNames } from './WorktreeNameSuggester'

export function createGitWorktreePort(): GitWorktreePort {
  return {
    listBranches: async input => await listGitBranches(input),
    listWorktrees: async input => await listGitWorktrees(input),
    getStatusSummary: async input => await getGitStatusSummary(input),
    getGraph: async input => await getGitGraph(input),
    getDefaultBranch: async input => await getGitDefaultBranch(input),
    createWorktree: async input => await createGitWorktree(input),
    removeWorktree: async input => await removeGitWorktree(input),
    renameBranch: async input => await renameGitBranch(input),
    suggestNames: async input => await suggestWorktreeNames(input),
  }
}
