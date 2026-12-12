import { pathToFileURL } from 'node:url'
import type {
  GetGitStatusSummaryResult,
  GitWorktreeInfo,
  ListGitWorktreesResult,
  ResolveGitHubPullRequestsResult,
} from '../../../shared/contracts/dto'
import type { CommandContext } from '../core/command'
import { CliError } from '../core/errors'

type Invoke = CommandContext['invoke']

/** The Space fields the Git reads need (as `space get` returns them). */
export interface GitSpace {
  id: string
  name: string
  directoryPath: string
  targetMountId?: string | null
}

/**
 * Where a Space's Git state lives, found the way the canvas finds it: the worktrees of the project
 * repository (or of the Space's mount), and the one closest to the Space's folder.
 */
export interface SpaceGitPlace {
  mountId: string | null
  /** The local path the worktrees were listed from; null on a mount. */
  repoPath: string | null
  /** The project folder, for a local Space; null on a mount or when unknown. */
  projectPath: string | null
  worktree: GitWorktreeInfo
  /** The repository's main working tree (the app offers Rename branch only on other worktrees). */
  mainWorktree: boolean
}

export type SpaceGitLocation =
  | { place: SpaceGitPlace }
  | { place: null; reason: string; failure?: unknown }

export interface SpacePullRequest {
  number: number
  title: string
  state: string
  isDraft: boolean
  url: string | null
}

export interface SpaceGitSummary {
  worktreePath: string
  mainWorktree: boolean
  branch: string | null
  head: string | null
  detached: boolean
  changedFiles: number | null
  stagedFiles: number | null
  unstagedFiles: number | null
  untrackedFiles: number | null
  conflictedFiles: number | null
  pullRequest: SpacePullRequest | null
}

export function comparablePath(path: string): string {
  const normalized = path
    .trim()
    .replace(/[/\\]+$/, '')
    .replaceAll('\\', '/')
  return /^[a-z]:\//i.test(normalized) ? normalized.toLowerCase() : normalized
}

/** A Worker-side path as a file URI, whichever platform the Worker runs on. */
export function workerFileUri(path: string): string {
  return pathToFileURL(path, { windows: /^([a-zA-Z]:[\\/]|\\\\)/.test(path) }).href
}

function closestWorktree(worktrees: GitWorktreeInfo[], directory: string): GitWorktreeInfo | null {
  const target = comparablePath(directory)
  let closest: GitWorktreeInfo | null = null
  for (const entry of worktrees) {
    const path = comparablePath(entry.path)
    if (
      path.length > 0 &&
      (target === path || target.startsWith(`${path}/`)) &&
      path.length > comparablePath(closest?.path ?? '').length
    ) {
      closest = entry
    }
  }
  return closest
}

function reasonOf(error: unknown, directory: string): string {
  if (error instanceof CliError && error.code === 'worktree.not_a_git_repo') {
    return `${directory} is not in a Git repository.`
  }
  return `Git state could not be read: ${error instanceof Error ? error.message : String(error)}`
}

async function projectPath(invoke: Invoke, projectId: string): Promise<string | null> {
  const listed = (await invoke('project.list', null)) as {
    projects?: { id: string; path?: string }[]
  }
  return listed.projects?.find(project => project.id === projectId)?.path?.trim() || null
}

/** Find the worktree that holds the Space's folder; a reason instead when there is none. */
export async function locateSpaceGit(
  invoke: Invoke,
  space: GitSpace,
  projectId: string,
): Promise<SpaceGitLocation> {
  const directory = space.directoryPath?.trim() ?? ''
  if (!directory) {
    return { place: null, reason: `Space "${space.name}" has no folder, so it has no Git state.` }
  }
  const mountId = space.targetMountId?.trim() || null
  let project: string | null = null
  const found = (repoPath: string | null, worktrees: GitWorktreeInfo[]) => {
    const worktree = closestWorktree(worktrees, directory)
    const mainWorktree = worktree === worktrees[0]
    return worktree
      ? { place: { mountId, repoPath, projectPath: project, worktree, mainWorktree } }
      : null
  }
  if (mountId) {
    try {
      const listed = (await invoke('gitWorktree.listWorktreesInMount', {
        mountId,
      })) as ListGitWorktreesResult
      return (
        found(null, listed.worktrees ?? []) ?? {
          place: null,
          reason: `${directory} is not in a Git repository.`,
        }
      )
    } catch (error) {
      return { place: null, reason: reasonOf(error, directory), failure: error }
    }
  }
  // The canvas lists the project repository's worktrees; a folder outside it is its own repository.
  project = await projectPath(invoke, projectId)
  const roots = [...new Set([project, directory])].filter((root): root is string => !!root)
  let failure: unknown = null
  for (const root of roots) {
    try {
      const listed = (await invoke('gitWorktree.listWorktrees', {
        repoPath: root,
      })) as ListGitWorktreesResult
      const location = found(root, listed.worktrees ?? [])
      if (location) {
        return location
      }
    } catch (error) {
      failure = error
    }
  }
  return {
    place: null,
    reason: failure ? reasonOf(failure, directory) : `${directory} is not in a Git repository.`,
    failure,
  }
}

async function pullRequestsEnabled(invoke: Invoke): Promise<boolean> {
  try {
    const setting = (await invoke('settings.get', { key: 'githubPullRequestsEnabled' })) as {
      value?: unknown
    }
    return setting.value !== false
  } catch {
    // An older Worker without settings.get: the setting's default is on.
    return true
  }
}

async function readPullRequest(
  invoke: Invoke,
  place: SpaceGitPlace,
  branch: string,
): Promise<SpacePullRequest | null> {
  if (!(await pullRequestsEnabled(invoke))) {
    return null
  }
  try {
    const result = (
      place.mountId
        ? await invoke('integration.github.resolvePullRequestsInMount', {
            mountId: place.mountId,
            branches: [branch],
          })
        : await invoke('integration.github.resolvePullRequests', {
            repoPath: place.repoPath,
            branches: [branch],
          })
    ) as Partial<ResolveGitHubPullRequestsResult>
    const summary = result.pullRequestsByBranch?.[branch]
    return summary
      ? {
          number: summary.number,
          title: summary.title,
          state: summary.state,
          isDraft: summary.isDraft,
          url: summary.ref?.url ?? null,
        }
      : null
  } catch {
    // No gh, not a GitHub remote, offline: the canvas shows no chip and nothing fails.
    return null
  }
}

/** The summary the Space header shows; Git failures become `null` plus a warning. */
export async function readSpaceGit(
  invoke: Invoke,
  space: GitSpace,
  projectId: string,
): Promise<{ git: SpaceGitSummary | null; warnings: string[] }> {
  const location = await locateSpaceGit(invoke, space, projectId)
  if (!location.place) {
    return { git: null, warnings: [location.reason] }
  }
  const { place } = location
  const warnings: string[] = []
  const branch = place.worktree.branch?.trim() || null
  const [status, pullRequest] = await Promise.all([
    (place.mountId
      ? invoke('gitWorktree.statusSummaryInMount', {
          mountId: place.mountId,
          uri: workerFileUri(place.worktree.path),
        })
      : invoke('gitWorktree.statusSummary', { repoPath: place.worktree.path })
    ).then(
      value => value as Partial<GetGitStatusSummaryResult>,
      (error: unknown) => {
        warnings.push(
          `Git status could not be read: ${error instanceof Error ? error.message : String(error)}`,
        )
        return {} as Partial<GetGitStatusSummaryResult>
      },
    ),
    branch ? readPullRequest(invoke, place, branch) : Promise.resolve(null),
  ])
  const count = (value: number | undefined) => (typeof value === 'number' ? value : null)
  return {
    git: {
      worktreePath: place.worktree.path,
      mainWorktree: place.mainWorktree,
      branch,
      head: place.worktree.head ?? null,
      detached: !branch,
      changedFiles: count(status.changedFileCount),
      stagedFiles: count(status.stagedFileCount),
      unstagedFiles: count(status.unstagedFileCount),
      untrackedFiles: count(status.untrackedFileCount),
      conflictedFiles: count(status.conflicts),
      pullRequest,
    },
    warnings,
  }
}

/** One readable line for `-o table`: "review · 3 changed (1 staged, 2 untracked) · PR #12 open". */
export function gitTableLine(git: SpaceGitSummary | null | undefined): string {
  if (!git) {
    return 'none'
  }
  const parts = [git.branch ?? `detached ${git.head?.slice(0, 7) ?? ''}`.trim()]
  if (git.changedFiles === 0) {
    parts.push('clean')
  } else if (git.changedFiles !== null) {
    const detail = (
      [
        [git.stagedFiles, 'staged'],
        [git.unstagedFiles, 'unstaged'],
        [git.untrackedFiles, 'untracked'],
        [git.conflictedFiles, 'conflicted'],
      ] as const
    )
      .filter(([value]) => !!value)
      .map(([value, label]) => `${value} ${label}`)
    parts.push(`${git.changedFiles} changed${detail.length ? ` (${detail.join(', ')})` : ''}`)
  }
  if (git.pullRequest) {
    parts.push(
      `PR #${git.pullRequest.number} ${git.pullRequest.isDraft ? 'draft' : git.pullRequest.state}`,
    )
  }
  return parts.join(' · ')
}
