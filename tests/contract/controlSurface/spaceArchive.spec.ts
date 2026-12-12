// @vitest-environment node
import { expect, it, vi } from 'vitest'
import * as z from 'zod'
import { sessionGrantRule } from '../../../src/app/main/controlSurface/http/sessionGrantPolicy'
import { normalizePersistedAppState } from '../../../src/platform/persistence/sqlite/normalize'
import { getControlSurfaceOperation } from '../../../src/shared/contracts/controlSurface/operations'
import { spaceArchiveOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/space'
import { fakeGit, lifecycleSurface, projectId, seedState } from './spaceLifecycle.testUtils'

const frame = (x: number) => ({ position: { x, y: 40 }, width: 300, height: 200 })
const nodes = [
  { id: 'shell', kind: 'terminal', title: 'Shell', sessionId: 'pty-shell', ...frame(0) },
  { id: 'note', kind: 'note', title: 'Brief', task: { text: 'Scope' }, ...frame(400) },
  {
    id: 'site',
    kind: 'website',
    title: 'Docs',
    task: { url: 'https://example.com' },
    ...frame(800),
  },
  { id: 'keep', kind: 'note', title: 'Elsewhere', task: { text: 'Stay' }, ...frame(5000) },
]
const spaces = [
  {
    id: 'review',
    name: 'Review',
    directoryPath: '/trees/review',
    nodeIds: ['shell'],
    rect: { x: -40, y: 0, width: 2000, height: 600 },
  },
  {
    id: 'child',
    name: 'Notes',
    parentSpaceId: 'review',
    nodeIds: ['note', 'site'],
    rect: { x: 360, y: 20, width: 1200, height: 400 },
  },
  {
    id: 'other',
    name: 'Other',
    nodeIds: ['keep'],
    rect: { x: 4000, y: 0, width: 2000, height: 600 },
  },
]
const worktrees = [
  { path: '/repo', head: 'a1', branch: 'main' },
  { path: '/trees/review', head: 'b2', branch: 'review' },
]

async function read(store: Awaited<ReturnType<typeof lifecycleSurface>>['store']) {
  return normalizePersistedAppState(await store.readAppState())!.workspaces[0]
}

it('declares a strict interact command allowed for session grants', () => {
  expect(getControlSurfaceOperation('space.archive')).toBe(spaceArchiveOperation)
  expect(spaceArchiveOperation).toMatchObject({ kind: 'command', scope: 'interact' })
  // Level-aware: at the Collaborator level it ends only sessions the caller's tree started.
  expect(sessionGrantRule('space.archive')).toMatchObject({ access: 'constrained' })
  expect(
    z.toJSONSchema(spaceArchiveOperation.input, { io: 'input', unrepresentable: 'throw' }),
  ).toMatchObject({ additionalProperties: false, required: ['spaceId'] })
  expect(() => spaceArchiveOperation.normalize({ spaceId: 's', deleteBranch: true })).toThrow(
    expect.objectContaining({ code: 'common.invalid_input' }),
  )
})

it('dry run lists the full scope and changes nothing', async () => {
  const git = fakeGit({ listWorktrees: vi.fn(async () => worktrees) })
  const { store, invoke, killExactSession } = await lifecycleSurface(seedState({ nodes, spaces }), {
    git,
  })
  const before = await store.readAppStateRevision()
  const result = await invoke('space.archive', { spaceId: 'review', dryRun: true }, 'shell')
  expect(result).toMatchObject({
    ok: true,
    value: {
      changed: true,
      dryRun: true,
      revision: before,
      archiveRecordId: null,
      spaces: [
        { id: 'review', name: 'Review', parentSpaceId: null },
        { id: 'child', name: 'Notes', parentSpaceId: 'review' },
      ],
      nodes: [
        { id: 'shell', kind: 'terminal', title: 'Shell', spaceId: 'review' },
        { id: 'note', kind: 'note', title: 'Brief', spaceId: 'child' },
        { id: 'site', kind: 'website', title: 'Docs', spaceId: 'child' },
      ],
      sessions: [{ nodeId: 'shell', sessionId: 'pty-shell', kind: 'terminal' }],
      worktrees: [{ spaceId: 'review', path: '/trees/review', branch: 'review', action: 'keep' }],
      wouldLose: [],
      requiresIncludingSelf: true,
      requiresDiscardUncommitted: false,
    },
  })
  expect(await store.readAppStateRevision()).toBe(before)
  expect(killExactSession).not.toHaveBeenCalled()
  expect(git.removeWorktree).not.toHaveBeenCalled()
})

it('archives the subtree in one write, stops runtimes, keeps the worktree and records it', async () => {
  const git = fakeGit({ listWorktrees: vi.fn(async () => worktrees) })
  const { store, invoke, killExactSession, closeWebsiteNode } = await lifecycleSurface(
    seedState({ nodes, spaces }),
    { git },
  )
  const before = await store.readAppStateRevision()
  const result = await invoke('space.archive', { spaceId: 'review' })
  expect(result).toMatchObject({
    ok: true,
    value: {
      changed: true,
      revision: before + 1,
      archiveRecordId: expect.any(String),
      runtimeCleanup: { attempted: true, ok: true, failedNodeIds: [] },
      worktrees: [{ action: 'keep' }],
      warnings: [],
    },
  })
  expect(killExactSession).toHaveBeenCalledExactlyOnceWith('pty-shell')
  expect(closeWebsiteNode).toHaveBeenCalledExactlyOnceWith('site')
  expect(git.removeWorktree).not.toHaveBeenCalled()
  const workspace = await read(store)
  expect(workspace.spaces.map(space => space.id)).toEqual(['other'])
  expect(workspace.nodes.map(node => node.id)).toEqual(['keep'])
  expect(workspace.spaceArchiveRecords).toHaveLength(1)
  expect(workspace.spaceArchiveRecords[0]).toMatchObject({
    id: result.ok ? (result.value as { archiveRecordId: string }).archiveRecordId : '',
    archivedAt: '2026-12-01T10:00:00.000Z',
    git: { worktreePath: '/trees/review', branch: 'review', head: 'b2', pullRequest: null },
    space: { id: 'review', name: 'Review' },
    spaces: [{ id: 'review' }, { id: 'child', parentSpaceId: 'review' }],
    nodes: [
      { id: 'shell', kind: 'terminal' },
      { id: 'note', kind: 'note', text: 'Scope' },
    ],
  })
})

it('refuses to archive the caller’s own space unless includingSelf is passed', async () => {
  const { store, invoke, killExactSession } = await lifecycleSurface(seedState({ nodes, spaces }))
  const before = await store.readAppStateRevision()
  expect(await invoke('space.archive', { spaceId: 'child' }, 'note')).toMatchObject({
    ok: false,
    error: {
      code: 'common.invalid_input',
      details: { reason: 'including_self_required', nodeId: 'note' },
      debugMessage: expect.stringContaining('Nothing was changed.'),
    },
  })
  expect(await store.readAppStateRevision()).toBe(before)
  expect(
    await invoke('space.archive', { spaceId: 'child', includingSelf: true }, 'note'),
  ).toMatchObject({ ok: true, value: { changed: true } })
  expect(killExactSession).not.toHaveBeenCalled()
})

it('refuses to delete work that would be lost and lists exactly what', async () => {
  const git = fakeGit({
    listWorktrees: vi.fn(async () => worktrees),
    countUncommittedFiles: vi.fn(async () => 3),
    isBranchMerged: vi.fn(async () => false),
  })
  const { store, invoke } = await lifecycleSurface(seedState({ nodes, spaces }), { git })
  const before = await store.readAppStateRevision()
  const wouldLose = [
    { kind: 'uncommitted_changes', spaceId: 'review', path: '/trees/review', fileCount: 3 },
    { kind: 'unmerged_branch', spaceId: 'review', path: '/trees/review', branch: 'review' },
  ]
  expect(
    await invoke('space.archive', { spaceId: 'review', deleteWorktree: true, deleteBranch: true }),
  ).toMatchObject({
    ok: false,
    error: { code: 'worktree.remove_uncommitted_changes', details: { wouldLose } },
  })
  expect(await store.readAppStateRevision()).toBe(before)
  expect(git.removeWorktree).not.toHaveBeenCalled()

  const result = await invoke('space.archive', {
    spaceId: 'review',
    deleteWorktree: true,
    deleteBranch: true,
    discardUncommitted: true,
  })
  expect(result).toMatchObject({
    ok: true,
    value: { wouldLose, worktrees: [{ action: 'delete', deleteBranch: true, removed: true }] },
  })
  expect(git.removeWorktree).toHaveBeenCalledExactlyOnceWith({
    repoPath: '/repo',
    worktreePath: '/trees/review',
    force: true,
    deleteBranch: true,
  })
})

it('keeps a branch that gained unmerged commits after the preview', async () => {
  // Merged when the request is checked, not merged once the sessions have stopped.
  const git = fakeGit({
    listWorktrees: vi.fn(async () => worktrees),
    isBranchMerged: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
  })
  const { invoke } = await lifecycleSurface(seedState({ nodes, spaces }), { git })
  const result = await invoke('space.archive', {
    spaceId: 'review',
    deleteWorktree: true,
    deleteBranch: true,
  })
  expect(result).toMatchObject({
    ok: true,
    value: {
      changed: true,
      worktrees: [
        {
          removed: true,
          deletedBranch: null,
          error: 'Branch review was kept: it gained commits that are not merged.',
        },
      ],
    },
  })
  expect(git.removeWorktree).toHaveBeenCalledExactlyOnceWith({
    repoPath: '/repo',
    worktreePath: '/trees/review',
    force: false,
    deleteBranch: false,
  })
})

it('keeps the committed archive when a runtime refuses to stop or Git fails afterwards', async () => {
  const git = fakeGit({
    listWorktrees: vi.fn(async () => worktrees),
    removeWorktree: vi.fn(async () => {
      throw new Error('worktree is locked')
    }),
  })
  const { store, invoke } = await lifecycleSurface(seedState({ nodes, spaces }), {
    git,
    killExactSession: async () => {
      throw new Error('kill refused')
    },
  })
  const result = await invoke('space.archive', { spaceId: 'review', deleteWorktree: true })
  expect(result).toMatchObject({
    ok: true,
    value: {
      changed: true,
      runtimeCleanup: { attempted: true, ok: false, failedNodeIds: ['shell'] },
      worktrees: [{ removed: false, error: 'worktree is locked' }],
      warnings: ['runtime_stop_failed', 'worktree_remove_failed'],
    },
  })
  const workspace = await read(store)
  expect(workspace.spaces.map(space => space.id)).toEqual(['other'])
  expect(workspace.spaceArchiveRecords).toHaveLength(1)
})

it('a preview and the real archive report the same changed value and sessions, managed ones kept', async () => {
  const git = fakeGit({ listWorktrees: vi.fn(async () => worktrees) })
  const { store, invoke, killExactSession } = await lifecycleSurface(seedState({ nodes, spaces }), {
    git,
  })
  Object.assign(store, {
    observeManagedClaudeNode: (nodeId: string) => ({
      binding: nodeId === 'shell' ? { nodeId } : null,
    }),
  })
  const before = await store.readAppStateRevision()
  const dry = await invoke('space.archive', { spaceId: 'review', dryRun: true })
  const sessions = [{ nodeId: 'shell', sessionId: 'pty-shell', kind: 'terminal', kept: true }]
  expect(dry).toMatchObject({ ok: true, value: { changed: true, dryRun: true, sessions } })
  expect(await store.readAppStateRevision()).toBe(before)

  const real = await invoke('space.archive', { spaceId: 'review', includingSelf: true })
  expect(real).toMatchObject({ ok: true, value: { changed: true, dryRun: false, sessions } })
  expect(killExactSession).not.toHaveBeenCalled()
  expect(await invoke('space.archive', { spaceId: 'review' })).toMatchObject({
    ok: false,
    error: { code: 'space.not_found' },
  })
})

it('lists the saved archive records newest first, as the archive window shows them', async () => {
  const git = fakeGit({ listWorktrees: vi.fn(async () => worktrees) })
  const { surface, invoke } = await lifecycleSurface(seedState({ nodes, spaces }), { git })
  const list = (payload: unknown) =>
    surface.invoke({ now: () => new Date() } as never, {
      kind: 'query',
      id: 'space.listArchived',
      payload,
    })
  expect(await list({ projectId })).toMatchObject({ ok: true, value: { projectId, records: [] } })
  const first = await invoke('space.archive', { spaceId: 'review' })
  const second = await invoke('space.archive', { spaceId: 'other' })
  expect(first.ok && second.ok).toBe(true)
  const listed = await list({ projectId })
  expect(listed).toMatchObject({
    ok: true,
    value: {
      projectId,
      records: [
        { spaceId: 'other', name: 'Other', nodes: 1, branch: 'main', pullRequest: null },
        { spaceId: 'review', name: 'Review', nodes: 2, branch: 'review', pullRequest: null },
      ],
    },
  })
  expect(sessionGrantRule('space.listArchived')).toEqual({ access: 'allow' })
  expect(await list({ projectId: 'missing' })).toMatchObject({
    ok: false,
    error: { code: 'project.not_found' },
  })
  expect(await list({ projectId, extra: 1 })).toMatchObject({ ok: false })
})

it('says which windows the record saves and why a managed session is kept; the list row agrees', async () => {
  const git = fakeGit({ listWorktrees: vi.fn(async () => worktrees) })
  const { store, surface, invoke } = await lifecycleSurface(seedState({ nodes, spaces }), { git })
  Object.assign(store, {
    observeManagedClaudeNode: (nodeId: string) => ({
      binding: nodeId === 'shell' ? { nodeId } : null,
    }),
  })
  const rows = [
    { id: 'shell', saved: true },
    { id: 'note', saved: true },
    // A website window is closed without a snapshot: the archive window cannot restore it.
    { id: 'site', saved: false },
  ]
  const sessions = [{ nodeId: 'shell', kept: true, keptReason: 'managed_claude_session' }]
  for (const dryRun of [true, false]) {
    // eslint-disable-next-line no-await-in-loop -- The dry run, then the real run, on the same state.
    const result = await invoke('space.archive', {
      spaceId: 'review',
      includingSelf: true,
      ...(dryRun ? { dryRun: true } : {}),
    })
    expect(result).toMatchObject({ ok: true, value: { nodes: rows, sessions } })
  }
  const listed = await surface.invoke({ now: () => new Date() } as never, {
    kind: 'query',
    id: 'space.listArchived',
    payload: { projectId },
  })
  expect(listed).toMatchObject({
    ok: true,
    value: { records: [{ spaceId: 'review', nodes: 2, closed: 1 }] },
  })
})

it('counts as closed only members that were nodes: a dangling member id is not a closed window', async () => {
  const git = fakeGit({ listWorktrees: vi.fn(async () => worktrees) })
  const dangling = spaces.map(space =>
    space.id === 'child' ? { ...space, nodeIds: [...space.nodeIds, 'gone'] } : space,
  )
  const { surface, invoke } = await lifecycleSurface(seedState({ nodes, spaces: dangling }), {
    git,
  })
  const archived = await invoke('space.archive', { spaceId: 'review', includingSelf: true })
  expect(archived).toMatchObject({ ok: true })
  const listed = await surface.invoke({ now: () => new Date() } as never, {
    kind: 'query',
    id: 'space.listArchived',
    payload: { projectId },
  })
  // nodes + closed is what space archive listed: the note and shell saved, the website closed.
  expect(listed).toMatchObject({
    ok: true,
    value: { records: [{ spaceId: 'review', nodes: 2, closed: 1 }] },
  })
})
