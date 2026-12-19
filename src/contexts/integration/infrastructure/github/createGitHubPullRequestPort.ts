import type { GitHubPullRequestPort } from '../../application/ports'
import { resolveGitHubPullRequests } from './GitHubPullRequestGhService'

export function createGitHubPullRequestPort(): GitHubPullRequestPort {
  return {
    resolvePullRequests: async input => await resolveGitHubPullRequests(input),
  }
}
