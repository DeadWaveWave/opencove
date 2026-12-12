import { createAppError } from '../../../errors/appError'
import type { ListWorktreesInput, CreateWorktreeInput, ArchiveWorktreeInput } from '../../dto'
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object'
}

function normalizeOptionalString(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null
  }

  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function normalizeListWorktreesPayload(payload: unknown): ListWorktreesInput {
  if (payload === null || payload === undefined) {
    return { projectId: null }
  }

  if (!isRecord(payload)) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree.list.',
    })
  }

  const projectId = normalizeOptionalString(payload.projectId)
  return { projectId }
}

export function normalizeCreateWorktreePayload(payload: unknown): CreateWorktreeInput {
  if (!isRecord(payload)) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree.create.',
    })
  }

  const spaceIdRaw = payload.spaceId
  if (typeof spaceIdRaw !== 'string') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree.create spaceId.',
    })
  }

  const spaceId = spaceIdRaw.trim()
  if (spaceId.length === 0) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Missing payload for worktree.create spaceId.',
    })
  }

  const name = normalizeOptionalString(payload.name)
  const base = normalizeOptionalString(payload.base)
  const branch = normalizeOptionalString(payload.branch)
  if (branch && (name || base)) {
    throw createAppError('common.invalid_input', {
      debugMessage:
        'worktree.create: branch checks out an existing branch and cannot be combined with name or base.',
    })
  }

  // Absent optional fields stay absent: a payload without them normalizes exactly as before.
  return {
    spaceId,
    name,
    ...(base ? { base } : {}),
    ...(branch ? { branch } : {}),
    ...(payload.keepSpaceName === true ? { keepSpaceName: true } : {}),
  }
}

export function normalizeArchiveWorktreePayload(payload: unknown): ArchiveWorktreeInput {
  if (!isRecord(payload)) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree.archive.',
    })
  }

  const spaceIdRaw = payload.spaceId
  if (typeof spaceIdRaw !== 'string') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree.archive spaceId.',
    })
  }

  const spaceId = spaceIdRaw.trim()
  if (spaceId.length === 0) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Missing payload for worktree.archive spaceId.',
    })
  }

  const force = payload.force
  if (force !== undefined && force !== null && typeof force !== 'boolean') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree.archive force.',
    })
  }

  const deleteBranch = payload.deleteBranch
  if (deleteBranch !== undefined && deleteBranch !== null && typeof deleteBranch !== 'boolean') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Invalid payload for worktree.archive deleteBranch.',
    })
  }

  return {
    spaceId,
    force: force ?? null,
    deleteBranch: deleteBranch ?? null,
  }
}
