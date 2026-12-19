import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'

const execFileAsync = promisify(execFile)
const GIT_WORKTREE_TEST_TIMEOUT_MS = 30_000

async function runGit(args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
  const result = await execFileAsync('git', args, {
    cwd,
    env: process.env,
    maxBuffer: 1024 * 1024,
  })

  return {
    stdout: result.stdout?.toString() ?? '',
    stderr: result.stderr?.toString() ?? '',
  }
}

async function createTempRepo(): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), 'cove-worktree-'))

  await runGit(['init'], repoDir)
  await runGit(['config', 'user.email', 'test@example.com'], repoDir)
  await runGit(['config', 'user.name', 'OpenCove Test'], repoDir)
  await runGit(['config', 'core.autocrlf', 'false'], repoDir)
  await runGit(['config', 'core.safecrlf', 'false'], repoDir)

  await writeFile(join(repoDir, 'README.md'), '# temp\n', 'utf8')
  await runGit(['add', '.'], repoDir)
  await runGit(['commit', '-m', 'init'], repoDir)

  return repoDir
}

async function createTempRepoWithoutCommit(): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), 'cove-worktree-empty-'))

  await runGit(['init'], repoDir)
  await runGit(['config', 'user.email', 'test@example.com'], repoDir)
  await runGit(['config', 'user.name', 'OpenCove Test'], repoDir)
  await runGit(['config', 'core.autocrlf', 'false'], repoDir)
  await runGit(['config', 'core.safecrlf', 'false'], repoDir)

  return repoDir
}

describe('GitWorktreeService', () => {
  let repoDir = ''

  afterEach(async () => {
    if (!repoDir) {
      return
    }

    await rm(repoDir, { recursive: true, force: true })
    repoDir = ''
  })

  it(
    'lists worktrees and creates a new worktree under the configured root',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const worktreesRoot = join(repoDir, '.opencove', 'worktrees')
      await mkdir(worktreesRoot, { recursive: true })

      const { createGitWorktree, listGitWorktrees } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      const initial = await listGitWorktrees({ repoPath: canonicalRepoDir })
      expect(initial.worktrees.some(entry => entry.path === canonicalRepoDir)).toBe(true)

      const created = await createGitWorktree({
        repoPath: canonicalRepoDir,
        worktreesRoot,
        branchMode: { kind: 'new', name: 'space-a', startPoint: 'HEAD' },
      })

      expect(created.branch).toBe('space-a')
      expect(created.path.startsWith(await realpath(worktreesRoot))).toBe(true)
      expect(basename(created.path)).toMatch(/^space-a--[0-9a-f]{8}$/)

      const after = await listGitWorktrees({ repoPath: canonicalRepoDir })
      expect(after.worktrees.some(entry => entry.path === created.path)).toBe(true)
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'keeps a slashed branch name, makes only the directory safe, and reports the head commit',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const worktreesRoot = join(repoDir, '.opencove', 'worktrees')

      const { createGitWorktree, listGitWorktrees } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      const created = await createGitWorktree({
        repoPath: canonicalRepoDir,
        worktreesRoot,
        branchMode: { kind: 'new', name: 'fix/empty-title', startPoint: 'HEAD' },
      })

      const headCommit = (await runGit(['rev-parse', 'HEAD'], canonicalRepoDir)).stdout.trim()
      expect(created.branch).toBe('fix/empty-title')
      expect(created.head).toBe(headCommit)
      expect(basename(created.path)).toMatch(/^fix-empty-title--[0-9a-f]{8}$/)
      const listed = await listGitWorktrees({ repoPath: canonicalRepoDir })
      expect(listed.worktrees.find(entry => entry.path === created.path)).toMatchObject({
        branch: 'fix/empty-title',
        head: headCommit,
      })
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'keeps a worktrees root inside the repository out of its git status, once',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const worktreesRoot = join(repoDir, '.opencove', 'worktrees')

      const { createGitWorktree } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      for (const name of ['space-a', 'space-b']) {
        await createGitWorktree({
          repoPath: canonicalRepoDir,
          worktreesRoot,
          branchMode: { kind: 'new', name, startPoint: 'HEAD' },
        })
      }

      const status = await runGit(['status', '--porcelain'], canonicalRepoDir)
      expect(status.stdout).toBe('')
      const exclude = await readFile(join(canonicalRepoDir, '.git', 'info', 'exclude'), 'utf8')
      expect(exclude.split('\n').filter(line => line === '/.opencove/worktrees/')).toHaveLength(1)
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'refuses to create a worktree when the repo has no commits yet',
    async () => {
      repoDir = await createTempRepoWithoutCommit()
      const canonicalRepoDir = await realpath(repoDir)
      const worktreesRoot = join(repoDir, '.opencove', 'worktrees')
      await mkdir(worktreesRoot, { recursive: true })

      const { createGitWorktree } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      await expect(
        createGitWorktree({
          repoPath: canonicalRepoDir,
          worktreesRoot,
          branchMode: { kind: 'new', name: 'space-a', startPoint: 'HEAD' },
        }),
      ).rejects.toMatchObject({
        code: 'worktree.repo_has_no_commits',
      })
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'removes a created worktree and optionally deletes its branch',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const worktreesRoot = join(repoDir, '.opencove', 'worktrees')
      await mkdir(worktreesRoot, { recursive: true })

      const { createGitWorktree, listGitBranches, listGitWorktrees, removeGitWorktree } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      const created = await createGitWorktree({
        repoPath: canonicalRepoDir,
        worktreesRoot,
        branchMode: { kind: 'new', name: 'space-remove', startPoint: 'HEAD' },
      })

      const removed = await removeGitWorktree({
        repoPath: canonicalRepoDir,
        worktreePath: created.path,
        force: false,
        deleteBranch: true,
      })

      expect(removed).toEqual({
        deletedBranchName: 'space-remove',
        branchDeleteError: null,
        directoryCleanupError: null,
      })

      const branchesAfter = await listGitBranches({ repoPath: canonicalRepoDir })
      expect(branchesAfter.branches).not.toContain('space-remove')

      const worktreesAfter = await listGitWorktrees({ repoPath: canonicalRepoDir })
      expect(worktreesAfter.worktrees.some(entry => entry.path === created.path)).toBe(false)
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'force removes a dirty worktree with untracked files',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const worktreesRoot = join(repoDir, '.opencove', 'worktrees')
      await mkdir(worktreesRoot, { recursive: true })

      const { createGitWorktree, listGitBranches, listGitWorktrees, removeGitWorktree } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      const created = await createGitWorktree({
        repoPath: canonicalRepoDir,
        worktreesRoot,
        branchMode: { kind: 'new', name: 'space-dirty-remove', startPoint: 'HEAD' },
      })

      await writeFile(join(created.path, 'scratch.txt'), 'untracked\n', 'utf8')

      const removed = await removeGitWorktree({
        repoPath: canonicalRepoDir,
        worktreePath: created.path,
        force: true,
        deleteBranch: false,
      })

      expect(removed).toEqual({
        deletedBranchName: null,
        branchDeleteError: null,
        directoryCleanupError: null,
      })

      const branchesAfter = await listGitBranches({ repoPath: canonicalRepoDir })
      expect(branchesAfter.branches).toContain('space-dirty-remove')

      const worktreesAfter = await listGitWorktrees({ repoPath: canonicalRepoDir })
      expect(worktreesAfter.worktrees.some(entry => entry.path === created.path)).toBe(false)
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'refuses to remove a dirty worktree without force and surfaces an actionable error',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const worktreesRoot = join(repoDir, '.opencove', 'worktrees')
      await mkdir(worktreesRoot, { recursive: true })

      const { createGitWorktree, listGitWorktrees, removeGitWorktree } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      const created = await createGitWorktree({
        repoPath: canonicalRepoDir,
        worktreesRoot,
        branchMode: { kind: 'new', name: 'space-dirty-refuse', startPoint: 'HEAD' },
      })

      await writeFile(join(created.path, 'scratch.txt'), 'untracked\n', 'utf8')

      await expect(
        removeGitWorktree({
          repoPath: canonicalRepoDir,
          worktreePath: created.path,
          force: false,
          deleteBranch: false,
        }),
      ).rejects.toMatchObject({
        code: 'worktree.remove_uncommitted_changes',
      })

      const worktreesAfter = await listGitWorktrees({ repoPath: canonicalRepoDir })
      expect(worktreesAfter.worktrees.some(entry => entry.path === created.path)).toBe(true)
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'renames the branch checked out by a worktree',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const worktreesRoot = join(repoDir, '.opencove', 'worktrees')
      await mkdir(worktreesRoot, { recursive: true })

      const { createGitWorktree, listGitBranches, listGitWorktrees, renameGitBranch } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      const created = await createGitWorktree({
        repoPath: canonicalRepoDir,
        worktreesRoot,
        branchMode: { kind: 'new', name: 'space-old', startPoint: 'HEAD' },
      })

      await renameGitBranch({
        repoPath: canonicalRepoDir,
        worktreePath: created.path,
        currentName: 'space-old',
        nextName: 'space-new',
      })

      const branchesAfter = await listGitBranches({ repoPath: canonicalRepoDir })
      expect(branchesAfter.branches).toContain('space-new')
      expect(branchesAfter.branches).not.toContain('space-old')

      const worktreesAfter = await listGitWorktrees({ repoPath: canonicalRepoDir })
      expect(worktreesAfter.worktrees).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: created.path,
            branch: 'space-new',
          }),
        ]),
      )
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'counts changed files from git status',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)

      await mkdir(join(repoDir, 'drafts', 'nested'), { recursive: true })

      const { getGitStatusSummary } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      await writeFile(join(repoDir, 'README.md'), '# temp updated\n', 'utf8')
      await writeFile(join(repoDir, 'drafts', 'nested', 'notes.md'), 'draft\n', 'utf8')
      await writeFile(join(repoDir, 'drafts', 'nested', 'todo.md'), 'todo\n', 'utf8')

      const summary = await getGitStatusSummary({ repoPath: canonicalRepoDir })
      expect(summary).toEqual({
        changedFileCount: 3,
        stagedFileCount: 0,
        unstagedFileCount: 1,
        untrackedFileCount: 2,
        conflicts: 0,
      })
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'does not refresh the index during background status observation',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const indexPath = join(repoDir, '.git', 'index')
      const oldIndexTime = new Date('2000-01-01T00:00:00.000Z')
      await utimes(indexPath, oldIndexTime, oldIndexTime)
      await utimes(join(repoDir, 'README.md'), new Date(), new Date())

      const { getGitStatusSummary } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      await expect(getGitStatusSummary({ repoPath: canonicalRepoDir })).resolves.toEqual({
        changedFileCount: 0,
        stagedFileCount: 0,
        unstagedFileCount: 0,
        untrackedFileCount: 0,
        conflicts: 0,
      })
      await expect(stat(indexPath)).resolves.toMatchObject({ mtimeMs: oldIndexTime.getTime() })
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'reads status without taking or deleting an existing index lock',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const indexLockPath = join(repoDir, '.git', 'index.lock')
      await writeFile(indexLockPath, '', 'utf8')

      const { getGitStatusSummary } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      await expect(getGitStatusSummary({ repoPath: canonicalRepoDir })).resolves.toEqual({
        changedFileCount: 0,
        stagedFileCount: 0,
        unstagedFileCount: 0,
        untrackedFileCount: 0,
        conflicts: 0,
      })
      await expect(stat(indexLockPath)).resolves.toMatchObject({ size: 0 })
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'reuses an existing worktree when the branch is already checked out',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const worktreesRoot = join(repoDir, '.opencove', 'worktrees')
      await mkdir(worktreesRoot, { recursive: true })

      const { createGitWorktree, listGitWorktrees } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      const created = await createGitWorktree({
        repoPath: canonicalRepoDir,
        worktreesRoot,
        branchMode: { kind: 'new', name: 'space-b', startPoint: 'HEAD' },
      })

      const beforeReuse = await listGitWorktrees({ repoPath: canonicalRepoDir })

      const reused = await createGitWorktree({
        repoPath: canonicalRepoDir,
        worktreesRoot,
        branchMode: { kind: 'existing', name: 'space-b' },
      })

      expect(reused).toEqual(
        expect.objectContaining({
          path: created.path,
          branch: 'space-b',
        }),
      )

      const afterReuse = await listGitWorktrees({ repoPath: canonicalRepoDir })
      expect(afterReuse.worktrees.length).toBe(beforeReuse.worktrees.length)
      expect(afterReuse.worktrees.filter(entry => entry.branch === 'space-b')).toHaveLength(1)
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )
  it(
    'starts a new branch at the requested base and refuses an unknown base before changing anything',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const worktreesRoot = join(repoDir, '.opencove', 'worktrees')
      await runGit(['checkout', '-b', 'feature'], repoDir)
      await writeFile(join(repoDir, 'feature.txt'), 'feature\n', 'utf8')
      await runGit(['add', '.'], repoDir)
      await runGit(['commit', '-m', 'feature work'], repoDir)
      await runGit(['checkout', '-'], repoDir)

      const { createGitWorktree, listGitWorktrees } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      const created = await createGitWorktree({
        repoPath: canonicalRepoDir,
        worktreesRoot,
        branchMode: { kind: 'new', name: 'review', startPoint: 'feature' },
      })
      await expect(stat(join(created.path, 'feature.txt'))).resolves.toBeTruthy()

      for (const startPoint of ['no-such-branch', '--detach']) {
        await expect(
          createGitWorktree({
            repoPath: canonicalRepoDir,
            worktreesRoot,
            branchMode: { kind: 'new', name: 'other', startPoint },
          }),
        ).rejects.toThrow(`Base "${startPoint}" is not a branch, tag or commit`)
      }
      const after = await listGitWorktrees({ repoPath: canonicalRepoDir })
      expect(after.worktrees.map(entry => entry.branch)).not.toContain('other')
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )

  it(
    'checks out an existing branch and refuses a branch that does not exist',
    async () => {
      repoDir = await createTempRepo()
      const canonicalRepoDir = await realpath(repoDir)
      const worktreesRoot = join(repoDir, '.opencove', 'worktrees')
      await runGit(['branch', 'topic'], repoDir)

      const { createGitWorktree } =
        await import('../../../src/contexts/worktree/infrastructure/git/GitWorktreeService')

      const created = await createGitWorktree({
        repoPath: canonicalRepoDir,
        worktreesRoot,
        branchMode: { kind: 'existing', name: 'topic' },
      })
      expect(created.branch).toBe('topic')
      await expect(
        createGitWorktree({
          repoPath: canonicalRepoDir,
          worktreesRoot,
          branchMode: { kind: 'existing', name: 'missing' },
        }),
      ).rejects.toThrow('Branch "missing" does not exist')
    },
    GIT_WORKTREE_TEST_TIMEOUT_MS,
  )
})
