// @vitest-environment node
import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { registerSyncHandlers } from '../../../src/app/main/controlSurface/handlers/syncHandlers'
import { registerWorkspaceHandlers } from '../../../src/app/main/controlSurface/handlers/workspaceHandlers'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import { listPersistedWorkspaceApprovalRoots } from '../../../src/contexts/workspace/infrastructure/approval/PersistedWorkspaceApproval'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'

// #427 keeps the approval boundary where it was: an agent session (session grant) can neither write
// workspace state nor approve a root, so no root becomes approved through it. The handlers below
// are wired as production wires them: state writes carry the approve-roots port.

const base = createControlSurfaceHttpServerContext({
  enableWebShell: false,
  ptyProtocolVersion: 1,
  replayWindowMaxBytes: 10,
})
const { grant } = new SessionGrantRegistry(() => true).issue({
  projectId: 'p',
  spaceId: 's',
  nodeId: 'n',
  sessionId: 'session',
})
const grantCtx = { ...base, requestAuth: { kind: 'session-grant' as const, grant } }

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
        spaces: [],
        activeSpaceId: null,
        nodes: [],
      },
    ],
    settings: {},
  }
}

async function fixture() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'opencove-grant-approval-')))
  const root = await realpath(await mkdtemp(join(tmpdir(), 'opencove-grant-approval-root-')))
  const approved = createApprovedWorkspaceStoreForPath(join(dir, 'approved.json'))
  const ok = { ok: true as const, level: 'full' as const, bytes: 0, revision: 1 }
  const store = {
    readAppStateRevision: async () => 0,
    readAppState: async () => null,
    writeAppState: vi.fn(async () => ok),
    writeWorkspaceStateRaw: vi.fn(async () => ok),
  } as unknown as PersistenceStore
  const surface = createControlSurface()
  registerSyncHandlers(surface, async () => store, {
    approveStateRoots: async state => {
      for (const rootPath of listPersistedWorkspaceApprovalRoots(state)) {
        await approved.registerRoot(rootPath)
      }
    },
  })
  registerWorkspaceHandlers(surface, { approvedWorkspaces: approved, userDataPath: dir })
  return { root, approved, store, surface }
}

it.each([
  ['sync.writeState', (root: string) => ({ state: stateWithRoot(root) })],
  ['sync.writeWorkspaceStateRaw', (root: string) => ({ raw: JSON.stringify(stateWithRoot(root)) })],
  ['workspace.approveRoot', (root: string) => ({ path: root })],
  ['workspace.allocateProjectPlaceholder', () => ({ projectId: 'project-1' })],
])('a session grant cannot reach %s, and no root becomes approved', async (id, payload) => {
  const f = await fixture()

  const result = await f.surface.invoke(grantCtx, {
    kind: 'command',
    id,
    payload: payload(f.root),
  })

  expect(result).toMatchObject({
    ok: false,
    error: { details: { message: expect.stringContaining('not available to agent terminals') } },
  })
  expect(await f.approved.isPathApproved(f.root)).toBe(false)
  expect(f.store.writeAppState).not.toHaveBeenCalled()
  expect(f.store.writeWorkspaceStateRaw).not.toHaveBeenCalled()
})

it('the raw write from a full-access caller does approve the root (the control for the rows above)', async () => {
  const f = await fixture()

  await f.surface.invoke(base, {
    kind: 'command',
    id: 'sync.writeWorkspaceStateRaw',
    payload: { raw: JSON.stringify(stateWithRoot(f.root)) },
  })

  expect(await f.approved.isPathApproved(f.root)).toBe(true)
})
