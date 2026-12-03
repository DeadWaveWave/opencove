import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import type { PersistWriteResult } from '../../../src/shared/contracts/dto'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import { listPersistedWorkspaceApprovalRoots } from '../../../src/contexts/workspace/infrastructure/approval/PersistedWorkspaceApproval'
import { invokeHandledIpc } from './ipcTestUtils'

// #427: Main's persistence.writeWorkspaceStateRaw is the third full-access state write. Like the
// Worker's sync writes it approves the roots of the state before the store write.

async function loadHandlers() {
  vi.resetModules()
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  vi.doMock('electron', () => ({
    ipcMain: {
      handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      },
      removeHandler: (channel: string) => handlers.delete(channel),
    },
  }))
  const { registerPersistenceIpcHandlers } =
    await import('../../../src/platform/persistence/sqlite/ipc/register')
  return { handlers, registerPersistenceIpcHandlers }
}

function stateRaw(root: string): string {
  return JSON.stringify({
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
        spaces: [],
        activeSpaceId: null,
        nodes: [],
      },
    ],
    settings: {},
  })
}

describe('persistence IPC writeWorkspaceStateRaw approves workspace roots (#427)', () => {
  it('approves the roots of the written state before the store write', async () => {
    const { handlers, registerPersistenceIpcHandlers } = await loadHandlers()
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'opencove-ipc-approval-')))
    const root = await realpath(await mkdtemp(join(tmpdir(), 'opencove-ipc-approval-root-')))
    const approved = createApprovedWorkspaceStoreForPath(join(dir, 'approved.json'))
    const approvedWhenWritten: boolean[] = []
    const store = {
      writeWorkspaceStateRaw: vi.fn(async (): Promise<PersistWriteResult> => {
        approvedWhenWritten.push(await approved.isPathApproved(root))
        return { ok: true, level: 'full', bytes: 0 }
      }),
    } as unknown as PersistenceStore
    registerPersistenceIpcHandlers(async () => store, {
      approveStateRoots: async state => {
        for (const rootPath of listPersistedWorkspaceApprovalRoots(state)) {
          await approved.registerRoot(rootPath)
        }
      },
    })

    const raw = JSON.stringify({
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
          spaces: [],
          activeSpaceId: null,
          nodes: [],
        },
      ],
      settings: {},
    })
    const result = await invokeHandledIpc<PersistWriteResult>(
      handlers.get(IPC_CHANNELS.persistenceWriteWorkspaceStateRaw),
      null,
      { raw },
    )

    expect(result.ok).toBe(true)
    expect(approvedWhenWritten).toEqual([true])
  })

  it('refuses to be built without the approve-roots port, even from untyped callers', async () => {
    const { registerPersistenceIpcHandlers } = await loadHandlers()
    expect(() =>
      registerPersistenceIpcHandlers(async () => ({}) as PersistenceStore, {} as never),
    ).toThrow(/approveStateRoots/)
  })

  it('does not write, and reports an error, when the roots cannot be approved', async () => {
    const { handlers, registerPersistenceIpcHandlers } = await loadHandlers()
    const store = {
      writeWorkspaceStateRaw: vi.fn(
        async (): Promise<PersistWriteResult> => ({
          ok: true,
          level: 'full',
          bytes: 0,
        }),
      ),
    } as unknown as PersistenceStore
    registerPersistenceIpcHandlers(async () => store, {
      approveStateRoots: async () => {
        throw new Error('approval store unavailable')
      },
    })

    const result = await invokeHandledIpc<PersistWriteResult>(
      handlers.get(IPC_CHANNELS.persistenceWriteWorkspaceStateRaw),
      null,
      { raw: stateRaw('/srv/project') },
    )

    expect(result.ok).toBe(false)
    expect(store.writeWorkspaceStateRaw).not.toHaveBeenCalled()
  })

  it("never approves a root for the renderer's writeAppState", async () => {
    const { handlers, registerPersistenceIpcHandlers } = await loadHandlers()
    const approveStateRoots = vi.fn(async () => undefined)
    const store = {
      writeAppState: vi.fn(
        async (): Promise<PersistWriteResult> => ({
          ok: true,
          level: 'full',
          bytes: 0,
        }),
      ),
    } as unknown as PersistenceStore
    registerPersistenceIpcHandlers(async () => store, { approveStateRoots })

    const result = await invokeHandledIpc<PersistWriteResult>(
      handlers.get(IPC_CHANNELS.persistenceWriteAppState),
      null,
      { state: JSON.parse(stateRaw('/srv/new-root')) },
    )

    expect(result.ok).toBe(true)
    expect(store.writeAppState).toHaveBeenCalledTimes(1)
    expect(approveStateRoots).not.toHaveBeenCalled()
  })
})
