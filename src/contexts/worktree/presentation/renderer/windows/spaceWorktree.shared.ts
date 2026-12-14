import type {
  CreateGitWorktreeBranchMode,
  GitWorktreeInfo,
  RemoveGitWorktreeResult,
} from '@shared/contracts/dto'
import type { TranslateFn } from '@app/renderer/i18n'
import { branchNameProblem } from '@shared/utils/gitBranchName'

export type BranchMode = 'new' | 'existing'
export type SpaceWorktreeViewMode = 'create' | 'archive'

export interface BlockingNodesSnapshot {
  agentNodeIds: string[]
  terminalNodeIds: string[]
}

export interface UpdateSpaceDirectoryOptions {
  markNodeDirectoryMismatch?: boolean
  archiveSpace?: boolean
  renameSpaceTo?: string
  targetMountId?: string | null
}

export interface ArchiveWorktreeCleanup {
  spaceId: string
  worktreePath: string
  deleteBranch: boolean
}

export type PendingOperation =
  | {
      kind: 'create'
      worktreesRoot: string
      branchMode: CreateGitWorktreeBranchMode
    }
  | {
      kind: 'archive'
      worktreeCleanups: ArchiveWorktreeCleanup[]
      archiveSpace: boolean
      force: boolean
    }

export type WorktreeApiClient = Window['opencoveApi']['worktree']

export function getWorktreeApiMethod<K extends keyof WorktreeApiClient>(
  worktreeApi: Partial<WorktreeApiClient> | null | undefined,
  method: K,
  t: TranslateFn,
): WorktreeApiClient[K] {
  const candidate = worktreeApi?.[method]
  if (typeof candidate !== 'function') {
    throw new Error(t('worktree.apiUnavailable'))
  }

  return candidate as WorktreeApiClient[K]
}

export async function removeArchiveWorktreesInOrder({
  cleanups,
  force,
  removeWorktree,
  repoPath,
}: {
  cleanups: ArchiveWorktreeCleanup[]
  force: boolean
  removeWorktree: WorktreeApiClient['remove']
  repoPath: string
}): Promise<RemoveGitWorktreeResult[]> {
  return cleanups.reduce<Promise<RemoveGitWorktreeResult[]>>(async (previousResults, cleanup) => {
    const results = await previousResults
    const result = await removeWorktree({
      repoPath,
      worktreePath: cleanup.worktreePath,
      force,
      deleteBranch: cleanup.deleteBranch,
    })
    return [...results, result]
  }, Promise.resolve([]))
}

export function normalizeComparablePath(pathValue: string): string {
  return pathValue.trim().replace(/[\\/]+$/, '')
}

export function resolveWorktreeRepoRootPath(
  workspacePath: string,
  worktrees: GitWorktreeInfo[],
): string {
  const normalizedWorkspacePath = normalizeComparablePath(workspacePath)
  const match =
    worktrees.find(entry => normalizeComparablePath(entry.path) === normalizedWorkspacePath) ?? null
  if (match) {
    return match.path
  }

  // Some callers provide a worktree snapshot without including the main workspace root (e.g. unit
  // tests or partial snapshots). If the workspace path is a parent directory of a worktree, treat
  // it as the repo root.
  const hasWorktreeUnderWorkspace = worktrees.some(entry => {
    const normalizedWorktreePath = normalizeComparablePath(entry.path)
    return (
      normalizedWorkspacePath.length > 0 &&
      normalizedWorktreePath.startsWith(`${normalizedWorkspacePath}/`)
    )
  })
  if (hasWorktreeUnderWorkspace) {
    return workspacePath
  }

  let shortest: { normalized: string; path: string } | null = null
  for (const entry of worktrees) {
    const normalized = normalizeComparablePath(entry.path)
    if (normalized.length === 0) {
      continue
    }
    if (!shortest || normalized.length < shortest.normalized.length) {
      shortest = { normalized, path: entry.path }
    }
  }

  return shortest?.path ?? workspacePath
}

export function resolveWorktreesRoot(workspacePath: string, worktreesRoot: string): string {
  const trimmed = worktreesRoot.trim()
  if (trimmed.length === 0) {
    return `${workspacePath.replace(/[\\/]+$/, '')}/.opencove/worktrees`
  }

  if (/^([a-zA-Z]:[\\/]|\/)/.test(trimmed)) {
    return trimmed.replace(/[\\/]+$/, '')
  }

  const base = workspacePath.replace(/[\\/]+$/, '')
  const normalizedCustom = trimmed
    .replace(/^[.][\\/]+/, '')
    .replace(/^[\\/]+/, '')
    .replace(/[\\/]+$/, '')

  return `${base}/${normalizedCustom}`
}

export function getBranchNameValidationError(value: string, t: TranslateFn): string | null {
  const problem = branchNameProblem(value)
  return problem ? t(`worktree.branchValidation.${problem}`) : null
}
