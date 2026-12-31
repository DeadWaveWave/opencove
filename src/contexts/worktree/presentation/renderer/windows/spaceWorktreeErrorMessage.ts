import { toErrorMessage } from '@app/renderer/shell/utils/format'
import { OpenCoveAppError } from '@shared/errors/appError'
import type { TranslateFn } from '@app/renderer/i18n'

export function toSpaceWorktreeErrorMessage(error: unknown, t: TranslateFn): string {
  if (error instanceof OpenCoveAppError && error.code === 'worktree.remove_uncommitted_changes') {
    return t('worktree.archiveUncommittedChangesWarning')
  }

  if (error instanceof OpenCoveAppError && error.code === 'worktree.repo_has_no_commits') {
    return t('worktree.initialCommitRequired')
  }

  return toErrorMessage(error)
}
