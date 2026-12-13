// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project, space } from './cliIdentity.helpers'

const TREE = '/repo/.opencove/worktrees/review'
const review = { ...space, id: 'space-review-1', name: 'Review', directoryPath: TREE }
const pullRequest = {
  ref: {
    providerId: 'github',
    kind: 'pull_request',
    id: '12',
    url: 'https://github.com/example/repo/pull/12',
  },
  number: 12,
  title: 'Review the login flow',
  state: 'open',
  isDraft: false,
  authorLogin: 'someone',
  updatedAt: null,
  baseRefName: 'main',
  headRefName: 'review',
}

function fixture(target: Record<string, unknown> = review) {
  const f = identityFixture()
  f.values['space.list'] = { projectId: project.id, spaces: [space, target] }
  f.values['space.get'] = { projectId: project.id, activeSpaceId: space.id, space: target }
  const worktrees = {
    worktrees: [
      { path: '/repo', head: 'a'.repeat(40), branch: 'main' },
      { path: TREE, head: 'b'.repeat(40), branch: 'review' },
    ],
  }
  f.values['gitWorktree.listWorktrees'] = worktrees
  f.values['gitWorktree.listWorktreesInMount'] = worktrees
  const status = {
    changedFileCount: 3,
    stagedFileCount: 1,
    unstagedFileCount: 1,
    untrackedFileCount: 1,
    conflicts: 0,
  }
  f.values['gitWorktree.statusSummary'] = status
  f.values['gitWorktree.statusSummaryInMount'] = status
  const pulls = {
    availability: { providerId: 'github', kind: 'available', transport: 'gh' },
    pullRequestsByBranch: { review: pullRequest },
  }
  f.values['integration.github.resolvePullRequests'] = pulls
  f.values['integration.github.resolvePullRequestsInMount'] = pulls
  f.values['settings.get'] = { key: 'githubPullRequestsEnabled', value: true }
  const branches = { current: 'review', branches: ['main', 'review', 'taken'] }
  f.values['gitWorktree.listBranches'] = branches
  f.values['gitWorktree.listBranchesInMount'] = branches
  return f
}

function failWith(f: ReturnType<typeof fixture>, id: string, error: Record<string, unknown>) {
  const original = f.io.fetch!
  f.io.fetch = async (url, init) =>
    JSON.parse(String(init?.body)).id === id
      ? new Response(JSON.stringify({ ok: false, error }))
      : original(url, init)
}

const sent = (f: ReturnType<typeof fixture>, id: string) =>
  f.requests.filter(request => request.id === id).map(request => request.payload)
const gitRequests = (f: ReturnType<typeof fixture>) =>
  f.requests.filter(request => /^(gitWorktree|integration)\./.test(request.id))

const reviewGit = {
  worktreePath: TREE,
  mainWorktree: false,
  branch: 'review',
  head: 'b'.repeat(40),
  detached: false,
  changedFiles: 3,
  stagedFiles: 1,
  unstagedFiles: 1,
  untrackedFiles: 1,
  conflictedFiles: 0,
  pullRequest: {
    number: 12,
    title: 'Review the login flow',
    state: 'open',
    isDraft: false,
    url: 'https://github.com/example/repo/pull/12',
  },
}

it('space get --git adds the summary the Space header shows, read like the app reads it', async () => {
  const f = fixture()
  expect(await run(['space', 'get', '--space', 'Review', '--git'], f.io), f.out()).toBe(0)
  const result = JSON.parse(f.out())
  expect(result.space).toMatchObject({ id: review.id, name: 'Review', git: reviewGit })
  expect(result.warnings).toEqual([])
  expect(sent(f, 'gitWorktree.listWorktrees')).toEqual([{ repoPath: '/repo' }])
  expect(sent(f, 'gitWorktree.statusSummary')).toEqual([{ repoPath: TREE }])
  expect(sent(f, 'integration.github.resolvePullRequests')).toEqual([
    { repoPath: '/repo', branches: ['review'] },
  ])
})

it('space get without --git sends no Git request and adds no git field', async () => {
  const f = fixture()
  expect(await run(['space', 'get', '--space', 'Review'], f.io)).toBe(0)
  expect(gitRequests(f)).toEqual([])
  const result = JSON.parse(f.out())
  expect(result.space.git).toBeUndefined()
  expect(result.warnings).toBeUndefined()
  // The project's default Space is not the Space read, nor one any window shows.
  expect(result).not.toHaveProperty('activeSpaceId')
})

it('a Space on a mount is read through the mount operations only', async () => {
  const f = fixture({ ...review, targetMountId: 'mount-1' })
  expect(await run(['space', 'get', '--space', 'Review', '--git'], f.io), f.out()).toBe(0)
  expect(JSON.parse(f.out()).space.git).toEqual(reviewGit)
  expect(gitRequests(f).map(request => request.id)).toEqual([
    'gitWorktree.listWorktreesInMount',
    'gitWorktree.statusSummaryInMount',
    'integration.github.resolvePullRequestsInMount',
  ])
  expect(sent(f, 'gitWorktree.listWorktreesInMount')).toEqual([{ mountId: 'mount-1' }])
  expect(sent(f, 'gitWorktree.statusSummaryInMount')).toEqual([
    { mountId: 'mount-1', uri: `file://${TREE}` },
  ])
  expect(sent(f, 'integration.github.resolvePullRequestsInMount')).toEqual([
    { mountId: 'mount-1', branches: ['review'] },
  ])
})

it('a Space with no folder reads as git: null with the reason in warnings', async () => {
  const f = fixture({ ...review, directoryPath: '' })
  expect(await run(['space', 'get', '--space', 'Review', '--git'], f.io)).toBe(0)
  const result = JSON.parse(f.out())
  expect(result.space.git).toBeNull()
  expect(result.warnings).toEqual(['Space "Review" has no folder, so it has no Git state.'])
  expect(gitRequests(f)).toEqual([])
})

it('a folder outside any Git repository reads as git: null, not an error', async () => {
  const f = fixture({ ...review, directoryPath: '/notes' })
  failWith(f, 'gitWorktree.listWorktrees', {
    code: 'worktree.not_a_git_repo',
    debugMessage: 'fatal: not a git repository',
  })
  expect(await run(['space', 'get', '--space', 'Review', '--git'], f.io), f.out()).toBe(0)
  const result = JSON.parse(f.out())
  expect(result.space.git).toBeNull()
  expect(result.warnings).toEqual(['/notes is not in a Git repository.'])
  expect(sent(f, 'gitWorktree.statusSummary')).toEqual([])
})

it('a folder in its own repository outside the project is listed from that folder', async () => {
  const f = fixture({ ...review, directoryPath: '/elsewhere/tool' })
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body))
    if (
      request.id === 'gitWorktree.listWorktrees' &&
      request.payload.repoPath === '/elsewhere/tool'
    ) {
      f.requests.push(request)
      return new Response(
        JSON.stringify({
          ok: true,
          value: { worktrees: [{ path: '/elsewhere/tool', head: 'c'.repeat(40), branch: 'dev' }] },
        }),
      )
    }
    return original(url, init)
  }
  expect(await run(['space', 'get', '--space', 'Review', '--git'], f.io), f.out()).toBe(0)
  expect(JSON.parse(f.out()).space.git).toMatchObject({
    worktreePath: '/elsewhere/tool',
    mainWorktree: true,
    branch: 'dev',
  })
  expect(sent(f, 'gitWorktree.listWorktrees')).toEqual([
    { repoPath: '/repo' },
    { repoPath: '/elsewhere/tool' },
  ])
  expect(sent(f, 'integration.github.resolvePullRequests')).toEqual([
    { repoPath: '/elsewhere/tool', branches: ['dev'] },
  ])
})

it.each([
  ['no pull request for the branch', { pullRequestsByBranch: { review: null } }],
  [
    'gh unavailable',
    {
      availability: { providerId: 'github', kind: 'unavailable', reason: 'command_not_found' },
      pullRequestsByBranch: { review: null },
    },
  ],
])('pullRequest is null with %s', async (_label, value) => {
  const f = fixture()
  f.values['integration.github.resolvePullRequests'] = value
  expect(await run(['space', 'get', '--space', 'Review', '--git'], f.io)).toBe(0)
  const result = JSON.parse(f.out())
  expect(result.space.git).toEqual({ ...reviewGit, pullRequest: null })
  expect(result.warnings).toEqual([])
})

it('a failed pull-request lookup leaves pullRequest null and fails nothing', async () => {
  const f = fixture()
  failWith(f, 'integration.github.resolvePullRequests', {
    code: 'integration.github.resolve_failed',
    debugMessage: 'offline',
  })
  expect(await run(['space', 'get', '--space', 'Review', '--git'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).space.git.pullRequest).toBeNull()
})

it('skips the pull-request lookup when GitHub PR Links is off, as the app does', async () => {
  const f = fixture()
  f.values['settings.get'] = { key: 'githubPullRequestsEnabled', value: false }
  expect(await run(['space', 'get', '--space', 'Review', '--git'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).space.git.pullRequest).toBeNull()
  expect(sent(f, 'settings.get')).toEqual([{ key: 'githubPullRequestsEnabled' }])
  expect(sent(f, 'integration.github.resolvePullRequests')).toEqual([])
})

it('a detached head reports detached: true and looks up no pull request', async () => {
  const f = fixture()
  f.values['gitWorktree.listWorktrees'] = {
    worktrees: [
      { path: '/repo', head: 'a'.repeat(40), branch: 'main' },
      { path: TREE, head: 'b'.repeat(40), branch: null },
    ],
  }
  expect(await run(['space', 'get', '--space', 'Review', '--git'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).space.git).toMatchObject({
    branch: null,
    head: 'b'.repeat(40),
    detached: true,
    pullRequest: null,
  })
  expect(sent(f, 'integration.github.resolvePullRequests')).toEqual([])
})

it('a failed status read keeps the branch and reports the counts as null', async () => {
  const f = fixture()
  failWith(f, 'gitWorktree.statusSummary', {
    code: 'worktree.status_summary_failed',
    debugMessage: 'index.lock exists',
  })
  expect(await run(['space', 'get', '--space', 'Review', '--git'], f.io)).toBe(0)
  const result = JSON.parse(f.out())
  expect(result.space.git).toMatchObject({
    branch: 'review',
    changedFiles: null,
    stagedFiles: null,
  })
  expect(result.warnings).toHaveLength(1)
  expect(result.warnings[0]).toMatch(/^Git status could not be read: /)
})

it('-o table shows the Git state on one readable line', async () => {
  const f = fixture()
  expect(await run(['space', 'get', '--space', 'Review', '--git', '-o', 'table'], f.io)).toBe(0)
  const [header, row] = f.out().trimEnd().split('\n')
  expect(header).toMatch(/^ID\s+NAME\s+DIRECTORYPATH\s+NODECOUNT\s+GIT$/)
  expect(row).toContain('review · 3 changed (1 staged, 1 unstaged, 1 untracked) · PR #12 open')
})

it('-o table without --git has no Git column', async () => {
  const f = fixture()
  expect(await run(['space', 'get', '--space', 'Review', '-o', 'table'], f.io)).toBe(0)
  expect(f.out().split('\n')[0]).not.toContain('GIT')
})

// worktree rename-branch

const renamed = (f: ReturnType<typeof fixture>) => [
  ...sent(f, 'gitWorktree.renameBranch'),
  ...sent(f, 'gitWorktree.renameBranchInMount'),
]

it('renames the branch of the Space’s worktree the way the app does', async () => {
  const f = fixture()
  expect(
    await run(['worktree', 'rename-branch', '--space', 'Review', 'feature/review'], f.io),
    f.out(),
  ).toBe(0)
  expect(sent(f, 'gitWorktree.renameBranch')).toEqual([
    { repoPath: '/repo', worktreePath: TREE, currentName: 'review', nextName: 'feature/review' },
  ])
  expect(JSON.parse(f.out())).toEqual({
    changed: true,
    space: { id: review.id, name: 'Review' },
    from: 'review',
    to: 'feature/review',
    warnings: [],
  })
  // The app writes nothing else after a rename: no Space update.
  expect(f.requests.some(request => request.id === 'space.update')).toBe(false)
})

it('reports the Space as it is after the rename, read again from the Worker', async () => {
  const f = fixture()
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { id?: string }
    if (body.id === 'gitWorktree.renameBranch') {
      f.values['space.get'] = {
        projectId: project.id,
        activeSpaceId: space.id,
        space: { ...review, name: 'Renamed elsewhere' },
      }
    }
    return original(url, init)
  }
  expect(await run(['worktree', 'rename-branch', '--space', 'Review', 'next'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).space).toEqual({ id: review.id, name: 'Renamed elsewhere' })
})

it('renames on a mount through gitWorktree.renameBranchInMount', async () => {
  const f = fixture({ ...review, targetMountId: 'mount-1' })
  expect(await run(['worktree', 'rename-branch', '--space', 'Review', 'next'], f.io)).toBe(0)
  expect(sent(f, 'gitWorktree.renameBranchInMount')).toEqual([
    { mountId: 'mount-1', worktreeUri: `file://${TREE}`, currentName: 'review', nextName: 'next' },
  ])
  expect(sent(f, 'gitWorktree.renameBranch')).toEqual([])
})

it('--dry-run validates and reports without renaming', async () => {
  const f = fixture()
  expect(
    await run(['worktree', 'rename-branch', '--space', 'Review', 'next', '--dry-run'], f.io),
  ).toBe(0)
  expect(JSON.parse(f.out())).toEqual({
    changed: true,
    dryRun: true,
    space: { id: review.id, name: 'Review' },
    from: 'review',
    to: 'next',
    warnings: [],
  })
  expect(sent(f, 'gitWorktree.listBranches')).toEqual([{ repoPath: '/repo' }])
  expect(renamed(f)).toEqual([])
})

it('--dry-run refuses a name another branch already has', async () => {
  const f = fixture()
  expect(
    await run(['worktree', 'rename-branch', '--space', 'Review', 'taken', '--dry-run'], f.io),
  ).toBe(1)
  expect(f.error()).toMatchObject({
    code: 'worktree.rename_branch_failed',
    message: 'Branch "taken" already exists. Nothing was changed.',
  })
  expect(f.error().next).toBeUndefined()
  expect(renamed(f)).toEqual([])
})

it.each([[[]], [['--dry-run']]])('the same name is changed: false %j', async extra => {
  const f = fixture()
  expect(
    await run(['worktree', 'rename-branch', '--space', 'Review', 'review', ...extra], f.io),
  ).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({ changed: false, from: 'review', to: 'review' })
  expect(renamed(f)).toEqual([])
})

it.each([
  ['feature..login', 'Branch name cannot contain "..". Nothing was changed.'],
  ['/review', 'Branch name cannot start or end with "/". Nothing was changed.'],
  ['a b', 'Branch name contains unsupported characters. Nothing was changed.'],
])('refuses %j before connecting', async (name, message) => {
  const f = fixture()
  expect(await run(['worktree', 'rename-branch', '--space', 'Review', name], f.io)).toBe(2)
  expect(f.error()).toMatchObject({ code: 'cli.usage', message })
  expect(f.fetch).not.toHaveBeenCalled()
})

it('refuses a Space on the project folder, like the app, and offers it a worktree', async () => {
  const f = fixture({ ...review, directoryPath: '/repo' })
  expect(await run(['worktree', 'rename-branch', '--space', 'Review', 'next'], f.io)).toBe(1)
  expect(f.error()).toMatchObject({
    code: 'worktree.rename_branch_failed',
    message:
      'Space "Review" uses the repository’s main folder; OpenCove renames only the branch of a Space’s own worktree. Nothing was changed.',
    next: [`opencove worktree create --space ${review.id}`],
  })
  expect(renamed(f)).toEqual([])
})

it.each([
  [{ directoryPath: '' }, 'Space "Review" has no folder, so it has no Git state.'],
  [{ directoryPath: '/notes' }, '/notes is not in a Git repository.'],
])('refuses a Space without a repository %j', async (change, reason) => {
  const f = fixture({ ...review, ...change })
  failWith(f, 'gitWorktree.listWorktrees', { code: 'worktree.not_a_git_repo', debugMessage: 'no' })
  expect(await run(['worktree', 'rename-branch', '--space', 'Review', 'next'], f.io)).toBe(1)
  expect(f.error()).toMatchObject({
    code: 'worktree.not_a_git_repo',
    message: `${reason} Nothing was changed.`,
  })
  expect(renamed(f)).toEqual([])
})

it('refuses a detached head: there is no branch to rename', async () => {
  const f = fixture()
  f.values['gitWorktree.listWorktrees'] = {
    worktrees: [
      { path: '/repo', head: 'a'.repeat(40), branch: 'main' },
      { path: TREE, head: 'b'.repeat(40), branch: null },
    ],
  }
  expect(await run(['worktree', 'rename-branch', '--space', 'Review', 'next'], f.io)).toBe(1)
  expect(f.error()).toMatchObject({
    code: 'worktree.rename_branch_failed',
    message: `Space "Review" has no branch checked out (detached at bbbbbbb). Nothing was changed.`,
  })
})

it('passes the Worker’s refusal on and says nothing was changed', async () => {
  const f = fixture()
  failWith(f, 'gitWorktree.renameBranch', {
    code: 'worktree.rename_branch_failed',
    debugMessage: 'Error: Branch "next" already exists',
  })
  expect(await run(['worktree', 'rename-branch', '--space', 'Review', 'next'], f.io)).toBe(1)
  expect(f.error()).toMatchObject({
    code: 'worktree.rename_branch_failed',
    message: 'Branch "next" already exists. Nothing was changed.',
  })
})

it('a rename whose answer was lost says only that, never that nothing was changed', async () => {
  const f = fixture()
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    if (JSON.parse(String(init?.body)).id === 'gitWorktree.renameBranch') {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
    }
    return original(url, init)
  }
  expect(await run(['worktree', 'rename-branch', '--space', 'Review', 'next'], f.io)).toBe(3)
  expect(f.error()).toMatchObject({
    code: 'context.unreachable',
    details: { outcome: 'unknown' },
    hint: 'The Worker may have applied this request: read the current state before sending it again.',
  })
  expect(f.error().message).not.toContain('Nothing was changed')
})
