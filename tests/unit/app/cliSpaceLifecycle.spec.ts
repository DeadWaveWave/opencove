// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const planning = { id: 'space-planning-1', name: 'Planning', directoryPath: '/repo', nodes: [] }

function fixture() {
  const f = identityFixture()
  f.values['space.list'] = { projectId: project.id, spaces: [space, planning] }
  f.values['space.move'] = { changed: true, revision: 2, id: space.id, warnings: [] }
  f.values['space.archive'] = { changed: true, revision: 3, spaceId: space.id, warnings: [] }
  return f
}

function failWith(f: ReturnType<typeof fixture>, id: string, error: Record<string, unknown>) {
  const original = f.io.fetch!
  f.io.fetch = async (url, init) =>
    JSON.parse(String(init?.body)).id === id
      ? new Response(JSON.stringify({ ok: false, error }))
      : original(url, init)
}

const payload = (f: ReturnType<typeof fixture>, id: string) =>
  f.requests.find(request => request.id === id)?.payload

it.each([
  [['--by', '10,-5.5'], { by: { dx: 10, dy: -5.5 } }],
  [
    ['--x', '0', '--y', '1200', '--root-canvas'],
    { position: { x: 0, y: 1200 }, to: { kind: 'root' } },
  ],
  [
    ['--to', 'Planning', '--dry-run'],
    { to: { kind: 'space', spaceId: planning.id }, dryRun: true },
  ],
  [['--near', 'Planning'], { near: { kind: 'space', spaceId: planning.id } }],
  [
    ['--near', 'Shell', '--allow-overlap'],
    { near: { kind: 'node', nodeId: node.id }, allowOverlap: true },
  ],
  [['--near', '@self'], { near: { kind: 'node', nodeId: node.id } }],
])('space move %j sends resolved targets', async (args, expected) => {
  const f = fixture()
  expect(await run(['space', 'move', '--space', 'Main', ...args], f.io), f.out()).toBe(0)
  expect(payload(f, 'space.move')).toEqual({ spaceId: space.id, ...expected })
  expect(JSON.parse(f.out())).toMatchObject({ changed: true })
})

it.each([
  [[], 'Supply a placement'],
  [['--x', '1'], '--x and --y must be given together'],
  [['--by', '1,2', '--near', 'Planning'], 'Choose one placement'],
  [['--by', 'right'], '--by must be two numbers'],
  [['--to', 'Planning', '--root-canvas'], ''],
])('space move %j is refused before any write', async (args, message) => {
  const f = fixture()
  expect(await run(['space', 'move', '--space', 'Main', ...args], f.io)).toBe(2)
  expect(f.error().message).toContain(message)
  expect(payload(f, 'space.move')).toBeUndefined()
})

it('turns an overlap refusal into a next step', async () => {
  const f = fixture()
  failWith(f, 'space.move', {
    code: 'layout.would_overlap',
    debugMessage: 'Moving space "Main" would make it overlap "Planning". Nothing was changed.',
  })
  expect(await run(['space', 'move', '--space', 'Main', '--by', '900,0'], f.io)).toBe(1)
  expect(f.error()).toMatchObject({
    code: 'layout.would_overlap',
    message: expect.stringContaining('Nothing was changed.'),
    hint: expect.stringContaining('--allow-overlap'),
  })
})

it('maps space archive flags and refuses --delete-branch alone', async () => {
  const f = fixture()
  expect(
    await run(
      ['space', 'archive', '--space', 'Main', '--dry-run', '--delete-worktree', '--delete-branch'],
      f.io,
    ),
  ).toBe(0)
  expect(payload(f, 'space.archive')).toEqual({
    spaceId: space.id,
    dryRun: true,
    deleteWorktree: true,
    deleteBranch: true,
  })
  const refused = fixture()
  expect(await run(['space', 'archive', '--space', 'Main', '--delete-branch'], refused.io)).toBe(2)
  expect(payload(refused, 'space.archive')).toBeUndefined()
})

it('explains the self refusal with the dry run and --including-self', async () => {
  const f = fixture()
  failWith(f, 'space.archive', {
    code: 'common.invalid_input',
    debugMessage: 'This space contains your own node. Nothing was changed.',
    details: { reason: 'including_self_required', nodeId: node.id },
  })
  expect(await run(['space', 'archive', '--space', '@self'], f.io)).toBe(2)
  expect(f.error().next).toEqual(['opencove space archive --space "@self" --including-self'])
  expect(f.error().hint).toContain('--dry-run')
})

it('has no space delete command', async () => {
  const f = fixture()
  expect(await run(['space', 'delete', '--space', 'Main'], f.io)).not.toBe(0)
  expect(f.requests.some(request => request.id === 'space.archive')).toBe(false)
})

it('lists archive records with space list --archived, in the caller project by default', async () => {
  const f = fixture()
  const record = {
    id: 'record-1',
    spaceId: 'space-old',
    name: 'Review',
    archivedAt: '2026-01-01T10:00:00.000Z',
    nodes: 3,
    closed: 1,
    branch: 'review',
    pullRequest: null,
  }
  f.values['space.listArchived'] = { projectId: project.id, records: [record] }
  expect(await run(['space', 'list', '--archived'], f.io)).toBe(0)
  expect(payload(f, 'space.listArchived')).toEqual({ projectId: project.id })
  expect(JSON.parse(f.out())).toEqual({ projectId: project.id, records: [record] })
  const table = fixture()
  table.values['space.listArchived'] = { projectId: project.id, records: [record] }
  expect(await run(['space', 'list', '--archived', '-o', 'table'], table.io)).toBe(0)
  // Saved nodes and the windows the archive closed without saving: together, what it listed.
  expect(table.out()).toMatch(/ID\s+NAME\s+ARCHIVEDAT\s+NODES\s+CLOSED\s+BRANCH/)
  expect(table.out()).toContain('record-1')
})

it('space list --archived outside OpenCove reads the only project, as space list does', async () => {
  const f = identityFixture(false)
  f.values['space.listArchived'] = { projectId: project.id, records: [] }
  expect(await run(['space', 'list', '--archived'], f.io)).toBe(0)
  expect(payload(f, 'space.listArchived')).toEqual({ projectId: project.id })
})

it('space list --archived outside OpenCove names the projects when several exist', async () => {
  const f = identityFixture(false)
  f.values['project.list'] = {
    projects: [project, { ...project, id: 'project-docs-1', name: 'Docs', path: '/docs' }],
  }
  expect(await run(['space', 'list', '--archived'], f.io)).toBe(6)
  expect(f.error().next).toEqual([
    `opencove space list --archived --project ${project.id}`,
    'opencove space list --archived --project project-docs-1',
    'opencove project list',
  ])
  expect(f.requests.some(request => request.id === 'space.listArchived')).toBe(false)
})

it('says in one stderr sentence what happens to the worktree and the branch, dry run and real', async () => {
  const worktree = {
    spaceId: space.id,
    spaceName: 'Main',
    path: '/trees/hotfix',
    branch: 'fix/empty-password',
    action: 'delete',
    deleteBranch: false,
    uncommittedFileCount: 0,
    branchMerged: null,
  }
  const said: string[] = []
  for (const dryRun of [true, false]) {
    const f = fixture()
    let stderr = ''
    f.io.stderr.write = text => {
      stderr += text
    }
    f.values['space.archive'] = {
      changed: true,
      revision: 3,
      dryRun,
      spaceId: space.id,
      worktrees: [dryRun ? worktree : { ...worktree, removed: true, deletedBranch: null }],
      warnings: [],
    }
    const argv = ['space', 'archive', '--space', 'Main', '--delete-worktree']
    // eslint-disable-next-line no-await-in-loop -- The dry run, then the real run.
    expect(await run(dryRun ? [...argv, '--dry-run'] : argv, f.io)).toBe(0)
    said.push(stderr)
  }
  expect(said).toEqual([
    'Dry run: would archive the Space; worktree /trees/hotfix would be removed; branch fix/empty-password would be kept. Nothing was changed.\n',
    'Worktree /trees/hotfix removed; branch fix/empty-password kept.\n',
  ])
})
