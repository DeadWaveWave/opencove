import { branchNameRefusal } from '../../../shared/utils/gitBranchName'
import type { GetSpaceResult, ListGitBranchesResult } from '../../../shared/contracts/dto'
import { defineCommand, type CommandContext } from '../core/command'
import { CliError, usage, withMessage } from '../core/errors'
import { shellWord } from '../core/shellWord'
import { outcomeUnknown } from '../core/transport'
import { quotedText } from '../core/visibleText'
import { declaredOutput } from './declaredOutput'
import { stringOption } from './nodes'
import { comparablePath, locateSpaceGit, workerFileUri, type SpaceGitPlace } from './spaceGit'

const NOTHING_CHANGED = 'Nothing was changed.'

function refused(message: string, next?: string[]): CliError {
  return new CliError(
    'worktree.rename_branch_failed',
    1,
    `${message} ${NOTHING_CHANGED}`,
    undefined,
    undefined,
    undefined,
    next,
  )
}

async function branchTaken(ctx: CommandContext, place: SpaceGitPlace, name: string) {
  const listed = (
    place.mountId
      ? await ctx.invoke('gitWorktree.listBranchesInMount', { mountId: place.mountId })
      : await ctx.invoke('gitWorktree.listBranches', { repoPath: place.repoPath })
  ) as Partial<ListGitBranchesResult>
  return (listed.branches ?? []).includes(name)
}

async function rename(ctx: CommandContext, place: SpaceGitPlace, from: string, to: string) {
  try {
    if (place.mountId) {
      await ctx.invoke('gitWorktree.renameBranchInMount', {
        mountId: place.mountId,
        worktreeUri: workerFileUri(place.worktree.path),
        currentName: from,
        nextName: to,
      })
    } else {
      await ctx.invoke('gitWorktree.renameBranch', {
        repoPath: place.repoPath,
        worktreePath: place.worktree.path,
        currentName: from,
        nextName: to,
      })
    }
  } catch (error) {
    // A lost answer says nothing about the rename: it may have happened, so no claim is added.
    if (
      error instanceof CliError &&
      !outcomeUnknown(error) &&
      !error.message.endsWith(NOTHING_CHANGED)
    ) {
      // The Worker reports Git's refusal as a stringified Error ("Error: Branch … already exists").
      const reason = error.message.replace(/^Error:\s*/, '').replace(/\.?\s*$/, '.')
      throw withMessage(error, `${reason} ${NOTHING_CHANGED}`)
    }
    throw error
  }
}

export const worktreeRenameBranchCommand = defineCommand({
  path: ['worktree', 'rename-branch'],
  summary: 'Rename the branch of a Space’s worktree',
  description:
    'Like Rename branch in the Space header: renames the branch of the Space’s own worktree and nothing else. The repository’s main folder and a detached head are refused.',
  connect: true,
  mutation: true,
  operation: 'gitWorktree.renameBranch',
  operationAliases: ['gitWorktree.renameBranchInMount'],
  serverValidation: true,
  positionals: [{ name: 'name', required: true }],
  options: {
    space: stringOption('Space ID', true),
    'dry-run': { type: 'boolean', description: 'Check the Space and the name; rename nothing' },
  },
  render: declaredOutput(['changed', 'dryRun', 'space', 'from', 'to', 'warnings'], {
    changed: true,
    space: { id: 'space-123', name: 'Review' },
    from: 'review',
    to: 'feature/review',
    warnings: [],
  }),
  dryRunVerb: 'rename the branch of',
  dryRunClause: value => {
    const { changed, from, to, space } = (value ?? {}) as {
      changed?: unknown
      from?: unknown
      to?: unknown
      space?: { name?: unknown }
    }
    if (changed !== true || typeof from !== 'string' || typeof to !== 'string') {
      return undefined
    }
    const where = typeof space?.name === 'string' ? ` in Space ${quotedText(space.name)}` : ''
    return `would rename branch ${quotedText(from)} to ${quotedText(to)}${where}`
  },
  examples: [
    'opencove worktree rename-branch --space "Review" feature/review',
    'opencove worktree rename-branch fix-login --dry-run',
  ],
  validateBeforeConnect({ positionals }) {
    const refusal = branchNameRefusal(positionals[0] ?? '')
    if (refusal) {
      usage(`${refusal} ${NOTHING_CHANGED}`)
    }
  },
  async execute(ctx) {
    const to = ctx.positionals[0].trim()
    const dryRun = ctx.options['dry-run'] === true
    const result = (await ctx.invoke('space.get', { spaceId: ctx.options.space })) as GetSpaceResult
    const space = { id: result.space.id, name: result.space.name }
    const location = await locateSpaceGit(ctx.invoke, result.space, result.projectId)
    if (!location.place) {
      const failure = location.failure
      if (failure instanceof CliError && failure.code !== 'worktree.not_a_git_repo') {
        throw failure
      }
      throw new CliError('worktree.not_a_git_repo', 1, `${location.reason} ${NOTHING_CHANGED}`)
    }
    const { place } = location
    if (place.mainWorktree) {
      const onProjectFolder =
        !place.mountId &&
        !!place.projectPath &&
        comparablePath(result.space.directoryPath) === comparablePath(place.projectPath)
      throw refused(
        `Space "${space.name}" uses the repository’s main folder; OpenCove renames only the branch of a Space’s own worktree.`,
        onProjectFolder ? [`opencove worktree create --space ${shellWord(space.id)}`] : undefined,
      )
    }
    const from = place.worktree.branch?.trim()
    if (!from) {
      throw refused(
        `Space "${space.name}" has no branch checked out (detached at ${place.worktree.head?.slice(0, 7) ?? 'an unknown commit'}).`,
      )
    }
    const outcome = (changed: boolean, after = space) => ({
      changed,
      ...(dryRun ? { dryRun: true } : {}),
      space: after,
      from,
      to,
      warnings: [],
    })
    if (from === to) {
      return outcome(false)
    }
    if (dryRun) {
      if (await branchTaken(ctx, place, to)) {
        throw refused(`Branch "${to}" already exists.`)
      }
      return outcome(true)
    }
    await rename(ctx, place, from, to)
    // Like the app, a rename keeps the Space's title; the result is the Space read after it (the
    // rename is done, so a failed read reports the Space as read before rather than failing).
    const now = (await ctx
      .invoke('space.get', { spaceId: space.id }, { fresh: true })
      .catch(() => result)) as GetSpaceResult
    return outcome(true, { id: now.space.id, name: now.space.name })
  },
})
