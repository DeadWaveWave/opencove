import type {
  ResolveGitHubPullRequestsInput,
  ResolveGitHubPullRequestsResult,
} from '../../../shared/contracts/dto'

export interface GitHubPullRequestPort {
  resolvePullRequests: (
    input: ResolveGitHubPullRequestsInput,
  ) => Promise<ResolveGitHubPullRequestsResult>
}
