import { describe, expect, it } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import { registerWorktreeHandlers } from '../../../src/app/main/controlSurface/handlers/worktreeHandlers'
import type {
  CreateGitWorktreeInput,
  GitWorktreeInfo,
  ListGitWorktreesResult,
} from '../../../src/shared/contracts/dto'

const ctx: ControlSurfaceContext = { now: () => new Date('2026-03-27T00:00:00.000Z') }

function setup(existingWorktrees: GitWorktreeInfo[] = []) {
  const appState = {
    formatVersion: 1,
    activeWorkspaceId: 'ws1',
    workspaces: [
      {
        id: 'ws1',
        name: 'Workspace',
        path: '/repo',
        worktreesRoot: '',
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: true,
        spaces: [
          {
            id: 's1',
            name: 'Review',
            directoryPath: '/repo',
            labelColor: null,
            nodeIds: [],
            rect: null,
          },
        ],
        activeSpaceId: null,
        nodes: [],
        spaceArchiveRecords: [],
      },
    ],
    settings: {},
  }
  const created: CreateGitWorktreeInput[] = []
  let writes = 0
  const store = {
    readAppState: async () => appState,
    readAppStateRevision: async () => 0,
    writeAppState: async () => {
      writes += 1
      return { ok: true, level: 'full', bytes: 1 }
    },
  }
  const surface = createControlSurface()
  registerWorktreeHandlers(surface, {
    approvedWorkspaces: { registerRoot: async () => undefined, isPathApproved: async () => true },
    getPersistenceStore: async () => store as never,
    topology: { listMounts: async () => ({ projectId: 'ws1', mounts: [] }) },
    gitWorktreePort: {
      listWorktrees: async (): Promise<ListGitWorktreesResult> => ({
        worktrees: [{ path: '/repo', head: null, branch: 'main' }, ...existingWorktrees],
      }),
      createWorktree: async input => {
        created.push(input)
        return { path: '/trees/wt', head: null, branch: input.branchMode.name }
      },
    } as never,
  })
  const create = (payload: unknown) =>
    surface.invoke(ctx, { kind: 'command', id: 'worktree.create', payload })
  return { create, created, writes: () => writes }
}

describe('worktree.create base and existing branch', () => {
  it('starts the new branch at the requested base, HEAD by default', async () => {
    const { create, created } = setup()
    expect((await create({ spaceId: 's1', name: 'fix', base: ' main ' })).ok).toBe(true)
    expect((await create({ spaceId: 's1', name: 'fix' })).ok).toBe(true)
    expect(created.map(input => input.branchMode)).toEqual([
      { kind: 'new', name: 'fix', startPoint: 'main' },
      { kind: 'new', name: 'fix', startPoint: 'HEAD' },
    ])
  })

  it('checks out an existing branch and names the Space after it', async () => {
    const { create, created } = setup()
    const result = await create({ spaceId: 's1', branch: 'feature/login' })
    expect(result).toMatchObject({ ok: true, value: { spaceName: 'feature/login' } })
    expect(created[0].branchMode).toEqual({ kind: 'existing', name: 'feature/login' })
  })

  it('refuses a branch another worktree has checked out and writes nothing', async () => {
    const { create, created, writes } = setup([{ path: '/trees/old', head: null, branch: 'topic' }])
    const result = await create({ spaceId: 's1', branch: 'topic' })
    expect(result).toMatchObject({ ok: false, error: { code: 'worktree.create_failed' } })
    expect(JSON.stringify(result)).toContain('already checked out at /trees/old')
    expect(created).toEqual([])
    expect(writes()).toBe(0)
  })

  it('creates an explicit --name as written, slash included, and says the Space was renamed', async () => {
    const { create, created } = setup()
    const result = await create({ spaceId: 's1', name: ' fix/empty-title ', base: 'main' })
    expect(created.map(input => input.branchMode)).toEqual([
      { kind: 'new', name: 'fix/empty-title', startPoint: 'main' },
    ])
    expect(result).toMatchObject({
      ok: true,
      value: { spaceName: 'fix/empty-title', spaceRenamed: true, previousSpaceName: 'Review' },
    })
  })

  it('derives a branch from the Space name when no --name is given', async () => {
    const { create, created } = setup()
    expect(await create({ spaceId: 's1' })).toMatchObject({
      ok: true,
      value: { spaceName: 'review', spaceRenamed: true, previousSpaceName: 'Review' },
    })
    expect(created[0].branchMode).toMatchObject({ kind: 'new', name: 'review' })
  })

  it('reports spaceRenamed false when the Space already has the branch name', async () => {
    const { create } = setup()
    expect(await create({ spaceId: 's1', name: 'Review' })).toMatchObject({
      ok: true,
      value: { spaceName: 'Review', spaceRenamed: false, previousSpaceName: 'Review' },
    })
  })

  it.each(['fix..title', 'fix title', 'fix/', '-fix'])(
    'refuses the branch name %j before anything changes',
    async name => {
      const { create, created, writes } = setup()
      const result = await create({ spaceId: 's1', name })
      expect(result).toMatchObject({ ok: false, error: { code: 'common.invalid_input' } })
      expect(JSON.stringify(result)).toContain('Nothing was changed.')
      expect(created).toEqual([])
      expect(writes()).toBe(0)
    },
  )

  it.each([
    { branch: 'topic', base: 'main' },
    { branch: 'topic', name: 'fix' },
  ])('rejects combining branch with %j', async extra => {
    const { create, created } = setup()
    expect(await create({ spaceId: 's1', ...extra })).toMatchObject({
      ok: false,
      error: { code: 'common.invalid_input' },
    })
    expect(created).toEqual([])
  })
})
