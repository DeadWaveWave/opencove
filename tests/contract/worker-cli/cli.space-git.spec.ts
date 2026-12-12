import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { MAIN, REVIEW, prepareRequestWorker, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

// The fixture lives inside this repository's checkout: Git must not find that repository above it.
const options = {
  prepare: async (root: string) => ({
    ...(await prepareRequestWorker(root)),
    GIT_CEILING_DIRECTORIES: root,
  }),
}

const git = (directory: string, ...args: string[]) =>
  promisify(execFile)('git', ['-C', directory, ...args]).then(result => result.stdout.trim())

test('an agent reads its Space’s Git state and renames the worktree branch', async () => {
  await withAgentRequest(
    { git: true },
    async ({ cli }) => {
      const created = await cli.run(['space', 'create', '--name', 'Review work', '--fields', 'id'])
      expect(created.status, created.stderr).toBe(0)
      const spaceId = created.json().id as string
      const worktree = await cli.run(['worktree', 'create', '--space', spaceId, '--name', 'review'])
      expect(worktree.status, worktree.stderr).toBe(0)
      const worktreePath = worktree.json().worktree.path as string
      // Creating a worktree names the Space after its branch, as in the app.
      const spaceName = worktree.json().spaceName as string
      await writeFile(join(worktreePath, 'notes.md'), 'Draft\n')

      const read = await cli.run(['space', 'get', '--space', spaceId, '--git'])
      expect(read.status, read.stderr).toBe(0)
      expect(read.json()).toMatchObject({
        space: {
          id: spaceId,
          git: {
            worktreePath,
            mainWorktree: false,
            branch: 'review',
            detached: false,
            changedFiles: 1,
            untrackedFiles: 1,
            pullRequest: null,
          },
        },
        warnings: [],
      })

      const dryRun = await cli.run([
        'worktree',
        'rename-branch',
        '--space',
        spaceId,
        'feature/review',
        '--dry-run',
      ])
      expect(dryRun.status, dryRun.stderr).toBe(0)
      expect(dryRun.json()).toMatchObject({ changed: true, dryRun: true, from: 'review' })
      expect(await git(worktreePath, 'branch', '--show-current')).toBe('review')

      const renamed = await cli.run([
        'worktree',
        'rename-branch',
        '--space',
        spaceId,
        'feature/review',
      ])
      expect(renamed.status, renamed.stderr).toBe(0)
      expect(renamed.json()).toEqual({
        changed: true,
        space: { id: spaceId, name: spaceName },
        from: 'review',
        to: 'feature/review',
        warnings: [],
      })
      expect(await git(worktreePath, 'branch', '--show-current')).toBe('feature/review')
      // The app keeps the Space's title on a branch rename; the result is the Space as it is now.
      const readBack = await cli.run(['space', 'get', '--space', spaceId, '--fields', 'id,name'])
      expect(readBack.status, readBack.stderr).toBe(0)
      expect(readBack.json().space).toEqual(renamed.json().space)

      const again = await cli.run(['space', 'get', '--space', spaceId, '--git', '--fields', 'git'])
      expect(again.status, again.stderr).toBe(0)
      expect(again.json().space.git.branch).toBe('feature/review')
      const table = await cli.run(['space', 'get', '--space', spaceId, '--git', '-o', 'table'])
      expect(table.status, table.stderr).toBe(0)
      expect(table.stdout).toContain('feature/review · 1 changed (1 untracked)')

      const same = await cli.run([
        'worktree',
        'rename-branch',
        '--space',
        spaceId,
        'feature/review',
      ])
      expect(same.status, same.stderr).toBe(0)
      expect(same.json()).toMatchObject({ changed: false })

      const taken = await cli.run(['worktree', 'rename-branch', '--space', spaceId, 'main'])
      expect(taken.status).toBe(1)
      expect(taken.error()).toMatchObject({
        code: 'worktree.rename_branch_failed',
        message: 'Branch "main" already exists. Nothing was changed.',
      })
      expect(await git(worktreePath, 'branch', '--show-current')).toBe('feature/review')

      const root = await cli.run(['worktree', 'rename-branch', '--space', MAIN, 'renamed'])
      expect(root.status).toBe(1)
      expect(root.error()).toMatchObject({
        code: 'worktree.rename_branch_failed',
        next: [`opencove worktree create --space ${MAIN}`],
      })
    },
    options,
  )
})

test('worktree create keeps a slashed --name, reports head and the Space rename', async () => {
  await withAgentRequest(
    { git: true },
    async ({ cli }) => {
      const created = await cli.run(['space', 'create', '--name', 'Hotfix', '--fields', 'id'])
      expect(created.status, created.stderr).toBe(0)
      const spaceId = created.json().id as string
      const before = await cli.run(['worktree', 'list', '--fields', 'path'])
      expect(before.status, before.stderr).toBe(0)

      const refused = await cli.run(['worktree', 'create', '--space', spaceId, '--name', 'fix..x'])
      expect(refused.status).toBe(2)
      expect(refused.error().message).toBe('Branch name cannot contain "..". Nothing was changed.')

      const result = await cli.run([
        'worktree',
        'create',
        '--space',
        spaceId,
        '--name',
        'fix/empty-title',
        '--base',
        'main',
      ])
      expect(result.status, result.stderr).toBe(0)
      const value = result.json()
      const worktreePath = value.worktree.path as string
      expect(value).not.toHaveProperty('activeSpaceId')
      expect(value).toMatchObject({
        spaceId,
        spaceName: 'fix/empty-title',
        spaceRenamed: true,
        previousSpaceName: 'Hotfix',
        worktree: {
          branch: 'fix/empty-title',
          head: await git(worktreePath, 'rev-parse', 'HEAD'),
        },
      })
      expect(await git(worktreePath, 'branch', '--show-current')).toBe('fix/empty-title')
      expect(worktreePath).not.toContain('fix/empty-title')

      const space = await cli.run(['space', 'get', '--space', spaceId, '--fields', 'name'])
      expect(space.json().space.name).toBe('fix/empty-title')
      const after = await cli.run(['worktree', 'list', '--fields', 'path'])
      expect(after.json().worktrees).toHaveLength(before.json().worktrees.length + 1)
    },
    options,
  )
})

test('worktree create --keep-name keeps the Space name; refusals say what exists', async () => {
  await withAgentRequest(
    { git: true },
    async ({ cli, worker }) => {
      const created = await cli.run(['space', 'create', '--name', 'Hotfix', '--fields', 'id'])
      expect(created.status, created.stderr).toBe(0)
      const spaceId = created.json().id as string
      const kept = await cli.run([
        'worktree',
        'create',
        '--space',
        spaceId,
        '--keep-name',
        '--name',
        'hotfix/x',
      ])
      expect(kept.status, kept.stderr).toBe(0)
      expect(kept.json()).toMatchObject({
        spaceName: 'Hotfix',
        spaceRenamed: false,
        previousSpaceName: 'Hotfix',
        worktree: { branch: 'hotfix/x' },
      })
      expect(kept.json()).not.toHaveProperty('warnings')
      const space = await cli.run(['space', 'get', '--space', spaceId, '--fields', 'name'])
      expect(space.json().space.name).toBe('Hotfix')

      const worktreePath = kept.json().worktree.path as string

      // Each refusal says what exists, that nothing changed, and a next that runs as written.
      const again = await cli.run(['worktree', 'create', '--space', spaceId, '--name', 'other'])
      expect(again.status).toBe(1)
      expect(again.error()).toMatchObject({
        code: 'worktree.create_failed',
        message: `Space "Hotfix" already has the worktree ${worktreePath} on branch "hotfix/x". Nothing was changed.`,
        next: [`opencove worktree archive --space ${spaceId}`],
      })
      const held = await cli.run(['worktree', 'create', '--space', 'Review', '--name', 'hotfix/x'])
      expect(held.status).toBe(1)
      expect(held.error().message).toBe(
        `Branch "hotfix/x" already exists and is checked out at ${worktreePath}. Nothing was changed.`,
      )
      expect(held.error().next).toBeUndefined()
      const free = await cli.run([
        'worktree',
        'create',
        '--space',
        'Review',
        '--name',
        'feature/login',
      ])
      expect(free.status).toBe(1)
      expect(free.error()).toMatchObject({
        message: 'Branch "feature/login" already exists. Nothing was changed.',
        next: [`opencove worktree create --space ${REVIEW} --branch feature/login`],
      })
      // The adopt command a worktree left without a Space is offered runs as written.
      const adopt = await cli.run([
        'space',
        'create',
        '--name',
        'hotfix/x',
        '--directory',
        worktreePath,
        '--project',
        'request-project',
      ])
      expect(adopt.status, adopt.stderr).toBe(0)
      expect(adopt.json().directoryPath).toBe(worktreePath)
      const review = await cli.run([
        'space',
        'get',
        '--space',
        'Review',
        '--fields',
        'directoryPath',
      ])
      expect(review.json().space.directoryPath).toBe(worker.workspace)
    },
    options,
  )
})

test('a Space whose folder is not a Git repository reads as git: null', async () => {
  await withAgentRequest(
    {},
    async ({ cli }) => {
      const read = await cli.run(['space', 'get', '--space', MAIN, '--git'])
      expect(read.status, read.stderr).toBe(0)
      expect(read.json().space.git).toBeNull()
      expect(read.json().warnings).toEqual([expect.stringMatching(/is not in a Git repository\.$/)])
    },
    options,
  )
})
