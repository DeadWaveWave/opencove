import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { MAIN, prepareRequestWorker, withAgentRequest } from './agent-requests.helpers'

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
