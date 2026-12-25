import type { TranslateFn } from '@app/renderer/i18n'
import type { GitWorktreeInfo } from '@shared/contracts/dto'
import { toShortSha } from './WorkspaceSpaceRegionsOverlay.helpers'

export interface SpaceBranchBadge {
  kind: string
  value: string
}

/** The branch a worktree has checked out, or its commit when it is detached. */
export function resolveSpaceBranchBadge(
  worktree: GitWorktreeInfo | null,
  t: TranslateFn,
): SpaceBranchBadge | null {
  if (worktree?.branch) {
    return { kind: t('worktree.branch'), value: worktree.branch }
  }
  return worktree?.head ? { kind: t('worktree.detached'), value: toShortSha(worktree.head) } : null
}
