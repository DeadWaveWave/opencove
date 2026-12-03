// @vitest-environment node

import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { registerSyncHandlers } from '../../../src/app/main/controlSurface/handlers/syncHandlers'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import { listPersistedWorkspaceApprovalRoots } from '../../../src/contexts/workspace/infrastructure/approval/PersistedWorkspaceApproval'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'

// #427: the approval of the roots a state write carries is part of the write boundary. It runs
// before the write reaches the store, so no reader can see the state while its roots are unapproved.

const ctx = createControlSurfaceHttpServerContext({
  enableWebShell: false,
  ptyProtocolVersion: 1,
  replayWindowMaxBytes: 10,
})

function stateWithRoot(root: string) {
  return {
    formatVersion: 1,
    activeWorkspaceId: 'ws-1',
    workspaces: [
      {
        id: 'ws-1',
        name: 'Workspace',
        path: root,
        worktreesRoot: root,
        pullRequestBaseBranchOptions: [],
        spaceArchiveRecords: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: true,
        spaces: [
          {
            id: 's-1',
            name: 'Main',
            directoryPath: root,
            labelColor: null,
            nodeIds: [],
            rect: null,
          },
        ],
        activeSpaceId: 's-1',
        nodes: [],
      },
    ],
    settings: {},
  }
}

async function createFixture() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'opencove-sync-approval-')))
  const root = await realpath(await mkdtemp(join(tmpdir(), 'opencove-sync-approval-root-')))
  const approved = createApprovedWorkspaceStoreForPath(join(dir, 'approved.json'))
  const approvedWhenWritten: boolean[] = []
  const write = async () => {
    approvedWhenWritten.push(await approved.isPathApproved(root))
    return { ok: true as const, level: 'full' as const, bytes: 0, revision: 1 }
  }
  const store = {
    readAppStateRevision: async () => 0,
    readAppState: async () => null,
    writeAppState: vi.fn(write),
    writeWorkspaceStateRaw: vi.fn(write),
  } as unknown as PersistenceStore
  const approveStateRoots = vi.fn(async (state: unknown) => {
    for (const rootPath of listPersistedWorkspaceApprovalRoots(state)) {
      await approved.registerRoot(rootPath)
    }
  })
  const surface = createControlSurface()
  return { root, approved, store, surface, approveStateRoots, approvedWhenWritten }
}

describe('sync write handlers approve the roots of the state they write (#427)', () => {
  it('sync.writeState approves before the store writes', async () => {
    const f = await createFixture()
    registerSyncHandlers(f.surface, async () => f.store, {
      approveStateRoots: f.approveStateRoots,
    })

    const result = await f.surface.invoke(ctx, {
      kind: 'command',
      id: 'sync.writeState',
      payload: { state: stateWithRoot(f.root) },
    })

    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(f.approveStateRoots).toHaveBeenCalledTimes(1)
    expect(f.approvedWhenWritten).toEqual([true])
  })

  it('sync.writeWorkspaceStateRaw approves before the store writes', async () => {
    const f = await createFixture()
    registerSyncHandlers(f.surface, async () => f.store, {
      approveStateRoots: f.approveStateRoots,
    })

    const result = await f.surface.invoke(ctx, {
      kind: 'command',
      id: 'sync.writeWorkspaceStateRaw',
      payload: { raw: JSON.stringify(stateWithRoot(f.root)) },
    })

    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(f.approveStateRoots).toHaveBeenCalledTimes(1)
    expect(f.approvedWhenWritten).toEqual([true])
  })

  it('does not write state whose roots could not be approved', async () => {
    const f = await createFixture()
    f.approveStateRoots.mockRejectedValueOnce(new Error('approval store unavailable'))
    registerSyncHandlers(f.surface, async () => f.store, {
      approveStateRoots: f.approveStateRoots,
    })

    const result = await f.surface.invoke(ctx, {
      kind: 'command',
      id: 'sync.writeState',
      payload: { state: stateWithRoot(f.root) },
    })

    expect(result.ok).toBe(false)
    expect(f.store.writeAppState).not.toHaveBeenCalled()
  })

  it('approves only after the revision check: a conflicting write approves nothing', async () => {
    const f = await createFixture()
    registerSyncHandlers(f.surface, async () => f.store, {
      approveStateRoots: f.approveStateRoots,
    })

    const result = await f.surface.invoke(ctx, {
      kind: 'command',
      id: 'sync.writeState',
      payload: { state: stateWithRoot(f.root), baseRevision: 7 },
    })

    expect(result.ok).toBe(false)
    expect(f.approveStateRoots).not.toHaveBeenCalled()
    expect(await f.approved.isPathApproved(f.root)).toBe(false)
  })

  it('does not write raw state whose roots could not be approved, and says so', async () => {
    const f = await createFixture()
    f.approveStateRoots.mockRejectedValueOnce(new Error('approval store unavailable'))
    registerSyncHandlers(f.surface, async () => f.store, {
      approveStateRoots: f.approveStateRoots,
    })

    const result = await f.surface.invoke(ctx, {
      kind: 'command',
      id: 'sync.writeWorkspaceStateRaw',
      payload: { raw: JSON.stringify(stateWithRoot(f.root)) },
    })

    expect(result.ok).toBe(false)
    expect(f.store.writeWorkspaceStateRaw).not.toHaveBeenCalled()
  })

  it('does not hand unparseable raw state to the approver', async () => {
    const f = await createFixture()
    registerSyncHandlers(f.surface, async () => f.store, {
      approveStateRoots: f.approveStateRoots,
    })

    await f.surface.invoke(ctx, {
      kind: 'command',
      id: 'sync.writeWorkspaceStateRaw',
      payload: { raw: '{not json' },
    })

    expect(f.approveStateRoots).not.toHaveBeenCalled()
  })

  it('refuses to be built without the approve-roots port, even from untyped callers', () => {
    const surface = createControlSurface()
    expect(() =>
      registerSyncHandlers(surface, async () => ({}) as PersistenceStore, {} as never),
    ).toThrow(/approveStateRoots/)
  })
})
