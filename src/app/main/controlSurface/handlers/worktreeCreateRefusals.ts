import { resolve } from 'node:path'
import type { GitWorktreeInfo } from '../../../../shared/contracts/dto'
import { createAppError, OpenCoveAppError } from '../../../../shared/errors/appError'
import { shellWord } from '../../../../shared/utils/shellWord'

const NOTHING_CHANGED = 'Nothing was changed.'

const samePath = (left: string, right: string) => resolve(left) === resolve(right)

/** A Space that already has its own folder: what it uses, and how to free it when it is a worktree. */
export function spaceHasDirectoryRefusal(input: {
  space: { id: string; name: string; directoryPath: string }
  worktrees: GitWorktreeInfo[]
}): OpenCoveAppError {
  const { space } = input
  const own = input.worktrees.find(entry => samePath(entry.path, space.directoryPath))
  if (!own) {
    return createAppError('worktree.create_failed', {
      debugMessage: `Space "${space.name}" uses ${space.directoryPath}, not the project folder; only a Space on the project folder gets a worktree. ${NOTHING_CHANGED}`,
    })
  }
  return createAppError('worktree.create_failed', {
    debugMessage: `Space "${space.name}" already has the worktree ${own.path}${own.branch ? ` on branch "${own.branch}"` : ''}. ${NOTHING_CHANGED}`,
    details: { next: [`opencove worktree archive --space ${shellWord(space.id)}`] },
  })
}

/**
 * Git's preflight refusals (a branch that exists or not, a bad base) happen before anything is
 * written: say so, and offer the existing branch when no worktree holds it. Other failures pass
 * through as they are.
 */
export async function gitPreflightRefusal(input: {
  error: unknown
  spaceId: string
  worktrees: () => Promise<GitWorktreeInfo[]>
}): Promise<unknown> {
  const { error } = input
  if (error instanceof OpenCoveAppError || !(error instanceof Error)) {
    return error
  }
  const message = error.message.trim().replace(/\.$/, '')
  const refused = (text: string, next?: string[]) =>
    createAppError('worktree.create_failed', {
      debugMessage: `${text} ${NOTHING_CHANGED}`,
      ...(next ? { details: { next } } : {}),
    })
  const exists = /^Branch "(.+)" already exists$/.exec(message)
  if (exists) {
    const branch = exists[1]
    const holder = (await input.worktrees().catch(() => [])).find(entry => entry.branch === branch)
    return holder
      ? refused(`Branch "${branch}" already exists and is checked out at ${holder.path}.`)
      : refused(`Branch "${branch}" already exists.`, [
          `opencove worktree create --space ${shellWord(input.spaceId)} --branch ${shellWord(branch)}`,
        ])
  }
  if (/^(Branch ".+" does not exist|Base ".+" is not a branch, tag or commit\b)/.test(message)) {
    return refused(`${message}.`)
  }
  return error
}
