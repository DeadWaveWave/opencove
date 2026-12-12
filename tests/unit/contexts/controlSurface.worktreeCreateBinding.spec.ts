import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerWorktreeHandlers } from '../../../src/app/main/controlSurface/handlers/worktreeHandlers'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { GitWorktreePort } from '../../../src/contexts/worktree/application/ports'
import type { PersistWriteResult } from '../../../src/shared/contracts/dto'
import { createAppErrorDescriptor } from '../../../src/shared/errors/appError'

const ctx = { now: () => new Date('2026-12-01T00:00:00Z') }

function fixture(worktreePath = '/repo/.opencove/worktrees/fix-login') {
  let state: NodeControlAppState = {
    formatVersion: 1,
    activeWorkspaceId: 'p1',
    settings: {},
    workspaces: [
      {
        id: 'p1',
        name: 'Project',
        path: '/repo',
        worktreesRoot: '',
        pullRequestBaseBranchOptions: [],
        environmentVariables: {},
        spaceArchiveRecords: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: false,
        activeSpaceId: 's1',
        nodes: [],
        spaces: [
          {
            id: 's1',
            name: 'Hotfix',
            directoryPath: '/repo',
            targetMountId: null,
            labelColor: null,
            nodeIds: [],
            rect: { x: 0, y: 0, width: 800, height: 600 },
          },
        ],
      },
    ],
  }
  let revision = 1
  const writeAppState = vi.fn(
    async (next: unknown, options?: { expectedRevision?: number }): Promise<PersistWriteResult> => {
      if (options?.expectedRevision !== undefined && options.expectedRevision !== revision) {
        return {
          ok: false,
          reason: 'unknown',
          error: createAppErrorDescriptor('persistence.invalid_state', {
            debugMessage: 'App state revision conflict',
          }),
        }
      }
      state = structuredClone(next as NodeControlAppState)
      revision += 1
      return { ok: true, level: 'full', bytes: 1, revision }
    },
  )
  const store = {
    readAppState: async () => structuredClone(state),
    readAppStateRevision: async () => revision,
    writeAppState,
  }
  const worktrees: { path: string; head: string | null; branch: string | null }[] = []
  /** Another writer between the Git step and the Space update. */
  let duringGit: (current: NodeControlAppState) => void = () => undefined
  const createWorktree = vi.fn(async (input: { branchMode: { name: string } }) => {
    duringGit(state)
    revision += 1
    return { path: worktreePath, head: 'abc1234', branch: input.branchMode.name }
  })
  const removeWorktree = vi.fn(async () => {
    duringGit(state)
    revision += 1
    return { deletedBranchName: 'fix/login', branchDeleteError: null, directoryCleanupError: null }
  })
  const surface = createControlSurface()
  registerWorktreeHandlers(surface, {
    approvedWorkspaces: { registerRoot: async () => undefined, isPathApproved: async () => true },
    getPersistenceStore: async () => store as never,
    topology: { listMounts: async () => ({ projectId: 'p1', mounts: [] }) },
    gitWorktreePort: {
      listWorktrees: async () => ({ worktrees }),
      createWorktree,
      removeWorktree,
    } as unknown as GitWorktreePort,
  })
  return {
    state: () => state,
    worktrees,
    bumpRevision: () => {
      revision += 1
    },
    writeAppState,
    createWorktree,
    onGit: (write: (current: NodeControlAppState) => void) => {
      duringGit = write
    },
    create: (payload: unknown) =>
      surface.invoke(ctx, { kind: 'command', id: 'worktree.create', payload }),
    archive: (payload: unknown) =>
      surface.invoke(ctx, { kind: 'command', id: 'worktree.archive', payload }),
  }
}

describe('worktree.create binds the Space after the Git step', () => {
  it('rebases the Space update onto a concurrent canvas write and keeps that write', async () => {
    const f = fixture()
    f.onGit(state => {
      state.workspaces[0].spaces[0].labelColor = 'red'
    })
    const result = await f.create({ spaceId: 's1', name: 'fix/login' })
    expect(result).toMatchObject({
      ok: true,
      value: { spaceName: 'fix/login', spaceRenamed: true, previousSpaceName: 'Hotfix' },
    })
    expect(f.state().workspaces[0].spaces[0]).toMatchObject({
      name: 'fix/login',
      directoryPath: '/repo/.opencove/worktrees/fix-login',
      labelColor: 'red',
    })
    expect(f.createWorktree).toHaveBeenCalledTimes(1)
  })

  it('replays the Space update when its first write conflicts, and keeps the concurrent write', async () => {
    const f = fixture()
    const write = f.writeAppState.getMockImplementation()!
    f.writeAppState.mockImplementationOnce(async (next, options) => {
      // Another writer lands between the binding's read and its write.
      f.state().workspaces[0].spaces[0].labelColor = 'blue'
      f.bumpRevision()
      return await write(next, options)
    })
    const result = await f.create({ spaceId: 's1', name: 'fix/login' })
    expect(result).toMatchObject({ ok: true, value: { spaceName: 'fix/login' } })
    expect(f.writeAppState).toHaveBeenCalledTimes(2)
    await expect(f.writeAppState.mock.results[0]?.value).resolves.toMatchObject({ ok: false })
    expect(f.state().workspaces[0].spaces[0]).toMatchObject({
      name: 'fix/login',
      labelColor: 'blue',
    })
    expect(f.createWorktree).toHaveBeenCalledTimes(1)
  })

  it('reports a Space archived meanwhile: the worktree exists, nothing claims success', async () => {
    const f = fixture()
    f.onGit(state => {
      state.workspaces[0].spaces = []
    })
    const result = await f.create({ spaceId: 's1', name: 'fix/login' })
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'worktree.create_failed',
        details: {
          spaceUpdated: false,
          worktree: { path: '/repo/.opencove/worktrees/fix-login', branch: 'fix/login' },
          next: [
            'opencove space create --name fix/login --directory /repo/.opencove/worktrees/fix-login --project p1',
            'opencove worktree list --project p1',
          ],
        },
      },
    })
    const message = JSON.stringify(result)
    expect(message).toContain('Space \\"Hotfix\\" was archived or removed while its worktree')
    expect(message).toContain('The worktree exists at /repo/.opencove/worktrees/fix-login')
    expect(message).not.toContain('worktree create')
    expect(f.writeAppState).not.toHaveBeenCalled()
  })

  it('reports a Space bound to another directory meanwhile and leaves it as it is', async () => {
    const f = fixture('/elsewhere/fix-login')
    f.onGit(state => {
      state.workspaces[0].spaces[0].directoryPath = '/repo/.opencove/worktrees/other'
    })
    const result = await f.create({ spaceId: 's1', name: 'fix/login' })
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'worktree.create_failed',
        details: { next: ['opencove worktree list --project p1'] },
      },
    })
    expect(JSON.stringify(result)).toContain('was bound to /repo/.opencove/worktrees/other')
    expect(f.state().workspaces[0].spaces[0].directoryPath).toBe('/repo/.opencove/worktrees/other')
  })

  it('keeps the Space name with keepSpaceName', async () => {
    const f = fixture()
    const result = await f.create({ spaceId: 's1', name: 'hotfix/x', keepSpaceName: true })
    expect(result).toMatchObject({
      ok: true,
      value: { spaceName: 'Hotfix', spaceRenamed: false, previousSpaceName: 'Hotfix' },
    })
    expect(f.state().workspaces[0].spaces[0]).toMatchObject({
      name: 'Hotfix',
      directoryPath: '/repo/.opencove/worktrees/fix-login',
    })
  })
})

describe('worktree.create refusals say what exists and that nothing changed', () => {
  it('names the worktree a Space already has and how to free it', async () => {
    const f = fixture()
    f.state().workspaces[0].spaces[0].directoryPath = '/repo/.opencove/worktrees/topic'
    f.worktrees.push({ path: '/repo/.opencove/worktrees/topic', head: 'abc', branch: 'topic' })
    const result = await f.create({ spaceId: 's1', name: 'other' })
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'worktree.create_failed',
        debugMessage:
          'Space "Hotfix" already has the worktree /repo/.opencove/worktrees/topic on branch "topic". Nothing was changed.',
        details: { next: ['opencove worktree archive --space s1'] },
      },
    })
    expect(f.createWorktree).not.toHaveBeenCalled()
  })

  it('offers the existing branch when no worktree holds it, and nothing when one does', async () => {
    const f = fixture()
    f.createWorktree.mockRejectedValue(new Error('Branch "main" already exists'))
    expect(await f.create({ spaceId: 's1', name: 'main' })).toMatchObject({
      ok: false,
      error: {
        code: 'worktree.create_failed',
        debugMessage: 'Branch "main" already exists. Nothing was changed.',
        details: { next: ['opencove worktree create --space s1 --branch main'] },
      },
    })
    f.worktrees.push({ path: '/repo', head: 'abc', branch: 'main' })
    const held = await f.create({ spaceId: 's1', name: 'main' })
    expect(held).toMatchObject({
      ok: false,
      error: {
        debugMessage:
          'Branch "main" already exists and is checked out at /repo. Nothing was changed.',
      },
    })
    expect(JSON.stringify(held)).not.toContain('next')
    expect(f.writeAppState).not.toHaveBeenCalled()
  })

  it('says a bad base changed nothing', async () => {
    const f = fixture()
    f.createWorktree.mockRejectedValue(
      new Error('Base "nope" is not a branch, tag or commit in this repository'),
    )
    expect(await f.create({ spaceId: 's1', name: 'x', base: 'nope' })).toMatchObject({
      ok: false,
      error: {
        debugMessage:
          'Base "nope" is not a branch, tag or commit in this repository. Nothing was changed.',
      },
    })
  })
})

describe('worktree.archive points the Space back at the project folder after the Git step', () => {
  const onWorktree = () => {
    const f = fixture()
    f.state().workspaces[0].spaces[0].directoryPath = '/repo/.opencove/worktrees/fix-login'
    return f
  }

  it('replays the Space update when its first write conflicts, and keeps the concurrent write', async () => {
    const f = onWorktree()
    const write = f.writeAppState.getMockImplementation()!
    f.writeAppState.mockImplementationOnce(async (next, options) => {
      f.state().workspaces[0].spaces[0].labelColor = 'blue'
      f.bumpRevision()
      return await write(next, options)
    })
    const result = await f.archive({ spaceId: 's1', deleteBranch: true })
    expect(result).toMatchObject({ ok: true, value: { spaceDirectoryPath: '/repo' } })
    expect(f.writeAppState).toHaveBeenCalledTimes(2)
    expect(f.state().workspaces[0].spaces[0]).toMatchObject({
      directoryPath: '/repo',
      labelColor: 'blue',
    })
  })

  it('reports a Space archived meanwhile: the worktree is gone, no retry is offered', async () => {
    const f = onWorktree()
    f.onGit(state => {
      state.workspaces[0].spaces = []
    })
    const result = await f.archive({ spaceId: 's1', deleteBranch: true })
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'worktree.remove_failed',
        debugMessage:
          'Removed the worktree /repo/.opencove/worktrees/fix-login and branch "fix/login", but Space "Hotfix" was archived or removed meanwhile, so no Space was updated. Nothing else was changed.',
        details: { spaceUpdated: false, next: ['opencove worktree list --project p1'] },
      },
    })
    expect(JSON.stringify(result)).not.toContain('worktree archive')
    expect(f.writeAppState).not.toHaveBeenCalled()
  })

  it('leaves a Space bound elsewhere meanwhile as it is', async () => {
    const f = onWorktree()
    f.onGit(state => {
      state.workspaces[0].spaces[0].directoryPath = '/repo/.opencove/worktrees/other'
    })
    const result = await f.archive({ spaceId: 's1' })
    expect(result).toMatchObject({ ok: false, error: { code: 'worktree.remove_failed' } })
    expect(JSON.stringify(result)).toContain(
      'Space \\"Hotfix\\" was bound to /repo/.opencove/worktrees/other meanwhile and keeps it.',
    )
    expect(f.state().workspaces[0].spaces[0].directoryPath).toBe('/repo/.opencove/worktrees/other')
  })
})
