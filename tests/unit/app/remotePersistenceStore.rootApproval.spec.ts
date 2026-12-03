// @vitest-environment node

import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { registerSyncHandlers } from '../../../src/app/main/controlSurface/handlers/syncHandlers'
import { createRemotePersistenceStore } from '../../../src/app/main/controlSurface/remote/remotePersistenceStore'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import { createStateRootApprover } from '../../../src/platform/persistence/sqlite/stateRootApproval'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import { withWorkerCompatibility } from '../../support/workerCompatibilityFetch'

// #427: the renderer's own write never approves a root. In Worker mode it travels Main's remote
// store -> sync.writeState on the Worker, the route that once approved. Wired end to end here with
// the real approver, a spy on it and the real approved-roots store.

const ctx = createControlSurfaceHttpServerContext({
  enableWebShell: false,
  ptyProtocolVersion: 1,
  replayWindowMaxBytes: 10,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function createWorkerFixture() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'opencove-remote-approval-')))
  const root = await realpath(await mkdtemp(join(tmpdir(), 'opencove-remote-approval-root-')))
  const approved = createApprovedWorkspaceStoreForPath(join(dir, 'approved.json'))
  const realApprover = createStateRootApprover(approved)
  const approveStateRoots = vi.fn(realApprover)
  let revision = 0
  const workerStore = {
    readAppStateRevision: async () => revision,
    readAppState: async () => null,
    writeAppState: vi.fn(async () => ({
      ok: true as const,
      level: 'full' as const,
      bytes: 0,
      revision: ++revision,
    })),
  } as unknown as PersistenceStore

  const surface = createControlSurface()
  registerSyncHandlers(surface, async () => workerStore, { approveStateRoots })

  const fetchMock = vi.fn(async (_input: unknown, init?: { body?: unknown }) => {
    const request = JSON.parse(String(init?.body))
    const result = await surface.invoke(ctx, request)
    return new Response(JSON.stringify({ __opencoveControlEnvelope: true, ...result }))
  })
  vi.stubGlobal('fetch', withWorkerCompatibility(fetchMock as unknown as typeof fetch))

  const mainStore = createRemotePersistenceStore(async () => ({
    hostname: '127.0.0.1',
    port: 4310,
    token: 'test',
  }))
  return { root, approved, approveStateRoots, workerStore, mainStore, fetchMock }
}

function stateWithRoot(root: string) {
  return {
    formatVersion: 1,
    activeWorkspaceId: 'ws-1',
    workspaces: [
      {
        id: 'ws-1',
        name: 'Workspace',
        path: root,
        nodes: [],
        spaces: [{ id: 's-1', name: 'Main', directoryPath: root, nodeIds: [], rect: null }],
        activeSpaceId: 's-1',
      },
    ],
    settings: {},
  }
}

describe('Worker-mode renderer write (Main remote store -> sync.writeState)', () => {
  it('reaches the Worker store and approves no root', async () => {
    const f = await createWorkerFixture()

    const result = await f.mainStore.writeAppState(stateWithRoot(f.root), { baseRevision: 0 })

    expect(result.ok, JSON.stringify(result)).toBe(true)
    const ids = f.fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).id)
    expect(ids).toContain('sync.writeState')
    expect(f.workerStore.writeAppState).toHaveBeenCalledTimes(1)
    expect(f.approveStateRoots).not.toHaveBeenCalled()
    expect(await f.approved.isPathApproved(f.root)).toBe(false)
  })
})
