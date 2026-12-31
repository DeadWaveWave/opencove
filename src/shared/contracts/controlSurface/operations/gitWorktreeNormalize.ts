import type {
  CreateGitWorktreeBranchMode,
  CreateGitWorktreeInput,
  GetGitDefaultBranchInput,
  GetGitStatusSummaryInput,
  ListGitBranchesInput,
  ListGitWorktreesInput,
  RemoveGitWorktreeInput,
  RenameGitBranchInput,
} from '../../dto'
import { isAbsolute } from 'node:path'
import { createAppError } from '../../../errors/appError'

function normalizeTextValue(value: unknown): string {
  if (typeof value !== 'string') {
    return ''
  }

  return value.trim()
}

function normalizeAbsolutePath(value: unknown, label: string): string {
  const normalized = normalizeTextValue(value)

  if (normalized.length === 0) {
    throw createAppError('common.invalid_input', { debugMessage: `Invalid ${label}` })
  }

  if (!isAbsolute(normalized)) {
    throw createAppError('common.invalid_input', {
      debugMessage: `${label} must be an absolute path`,
    })
  }

  return normalized
}

function normalizeBranchMode(value: unknown): CreateGitWorktreeBranchMode {
  if (!value || typeof value !== 'object') {
    throw createAppError('common.invalid_input', { debugMessage: 'Invalid branchMode' })
  }

  const record = value as Record<string, unknown>
  const kind = normalizeTextValue(record.kind)

  if (kind !== 'new' && kind !== 'existing') {
    throw createAppError('common.invalid_input', { debugMessage: 'Invalid branchMode.kind' })
  }

  const name = normalizeTextValue(record.name)
  if (name.length === 0) {
    throw createAppError('common.invalid_input', { debugMessage: 'Invalid branchMode.name' })
  }

  if (kind === 'existing') {
    return { kind: 'existing', name }
  }

  const startPoint = normalizeTextValue(record.startPoint)
  if (startPoint.length === 0) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid branchMode.startPoint',
    })
  }

  return { kind: 'new', name, startPoint }
}

export function normalizeListGitBranchesPayload(payload: unknown): ListGitBranchesInput {
  if (!payload || typeof payload !== 'object') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree:list-branches',
    })
  }

  const record = payload as Record<string, unknown>
  return {
    repoPath: normalizeAbsolutePath(record.repoPath, 'repoPath'),
  }
}

export function normalizeListGitWorktreesPayload(payload: unknown): ListGitWorktreesInput {
  if (!payload || typeof payload !== 'object') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree:list-worktrees',
    })
  }

  const record = payload as Record<string, unknown>
  return {
    repoPath: normalizeAbsolutePath(record.repoPath, 'repoPath'),
  }
}

export function normalizeGetGitStatusSummaryPayload(payload: unknown): GetGitStatusSummaryInput {
  if (!payload || typeof payload !== 'object') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree:list-status-summary',
    })
  }

  const record = payload as Record<string, unknown>
  return {
    repoPath: normalizeAbsolutePath(record.repoPath, 'repoPath'),
  }
}

export function normalizeGetGitDefaultBranchPayload(payload: unknown): GetGitDefaultBranchInput {
  if (!payload || typeof payload !== 'object') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree:get-default-branch',
    })
  }

  const record = payload as Record<string, unknown>
  return {
    repoPath: normalizeAbsolutePath(record.repoPath, 'repoPath'),
  }
}

export function normalizeCreateGitWorktreePayload(payload: unknown): CreateGitWorktreeInput {
  if (!payload || typeof payload !== 'object') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree:create',
    })
  }

  const record = payload as Record<string, unknown>
  return {
    repoPath: normalizeAbsolutePath(record.repoPath, 'repoPath'),
    worktreesRoot: normalizeAbsolutePath(record.worktreesRoot, 'worktreesRoot'),
    branchMode: normalizeBranchMode(record.branchMode),
  }
}

export function normalizeRemoveGitWorktreePayload(payload: unknown): RemoveGitWorktreeInput {
  if (!payload || typeof payload !== 'object') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree:remove',
    })
  }

  const record = payload as Record<string, unknown>
  return {
    repoPath: normalizeAbsolutePath(record.repoPath, 'repoPath'),
    worktreePath: normalizeAbsolutePath(record.worktreePath, 'worktreePath'),
    force: record.force === true,
    deleteBranch: record.deleteBranch === true,
  }
}

export function normalizeRenameGitBranchPayload(payload: unknown): RenameGitBranchInput {
  if (!payload || typeof payload !== 'object') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree:rename-branch',
    })
  }

  const record = payload as Record<string, unknown>
  return {
    repoPath: normalizeAbsolutePath(record.repoPath, 'repoPath'),
    worktreePath: normalizeAbsolutePath(record.worktreePath, 'worktreePath'),
    currentName: normalizeTextValue(record.currentName),
    nextName: normalizeTextValue(record.nextName),
  }
}
