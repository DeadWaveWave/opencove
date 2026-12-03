// @vitest-environment node

import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { registerControlSurfaceHttpServer } from '../../../src/app/main/controlSurface/controlSurfaceHttpServer'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
  disposeAndCleanup,
  invoke,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

// #427: a full-access state write introduces a workspace root the Worker has not approved. The
// Worker's approved-roots store owns approval, so the write approves the roots it carries before
// any reader (here: the next pty.spawn) can observe the state.

async function createServer(
  store = createInMemoryPersistenceStore(),
  spawnSession: () => Promise<{ sessionId: string }> = async () => ({ sessionId: 'test-session' }),
) {
  const userDataPath = await mkdtemp(join(tmpdir(), 'opencove-state-root-approval-'))
  const connectionFileName = 'control-surface.state-root-approval.test.json'
  const approvedWorkspaces = createApprovedWorkspaceStoreForPath(
    resolve(userDataPath, 'approved-workspaces.json'),
  )
  const server = registerControlSurfaceHttpServer({
    userDataPath,
    hostname: '127.0.0.1',
    port: 0,
    token: 'test-token',
    connectionFileName,
    approvedWorkspaces,
    createPersistenceStore: async () => store,
    ptyRuntime: {
      spawnSession,
      write: () => undefined,
      resize: () => undefined,
      kill: () => undefined,
      onData: () => () => undefined,
      onExit: () => () => undefined,
    },
  })
  const info = await server.ready
  return {
    userDataPath,
    server,
    baseUrl: `http://${info.hostname}:${info.port}`,
    connectionFilePath: resolve(userDataPath, connectionFileName),
  }
}

type Fixture = Awaited<ReturnType<typeof createServer>>

async function spawnIn(fixture: Fixture, cwd: string) {
  return await invoke(fixture.baseUrl, 'test-token', {
    kind: 'command',
    id: 'pty.spawn',
    payload: { cwd, cols: 80, rows: 24 },
  })
}

async function withFixture(
  run: (fixture: Fixture, freshRoot: string) => Promise<void>,
  store?: PersistenceStore,
  spawnSession?: () => Promise<{ sessionId: string }>,
  omitNodeDirectories = false,
) {
  const freshRoot = await realpath(await mkdtemp(join(tmpdir(), 'opencove-fresh-root-')))
  if (store) {
    // Written behind the gate, as a restore or a sync from elsewhere would.
    const state = createMinimalState(freshRoot, 'ws-1', 'space-1')
    state.workspaces[0]!.spaces[0]!.nodeIds = ['terminal-1']
    state.workspaces[0]!.nodes = [
      {
        id: 'terminal-1',
        title: 'Shell',
        position: { x: 0, y: 0 },
        width: 480,
        height: 320,
        kind: 'terminal',
        sessionId: '',
        status: null,
        startedAt: null,
        endedAt: null,
        exitCode: null,
        lastError: null,
        scrollback: null,
        executionDirectory: omitNodeDirectories ? null : freshRoot,
        expectedDirectory: omitNodeDirectories ? null : freshRoot,
        agent: null,
        task: null,
      } as never,
    ]
    await store.writeAppState(state)
  }
  const fixture = await createServer(store, spawnSession)
  try {
    await run(fixture, freshRoot)
  } finally {
    await disposeAndCleanup({
      server: fixture.server,
      userDataPath: fixture.userDataPath,
      connectionFilePath: fixture.connectionFilePath,
      baseUrl: fixture.baseUrl,
    })
  }
}

describe('Control Surface HTTP server (state writes approve their workspace roots, #427)', () => {
  it('refuses a spawn in a root no write has introduced', async () => {
    await withFixture(async (fixture, freshRoot) => {
      const refused = await spawnIn(fixture, freshRoot)
      expect(JSON.stringify(refused.data)).toContain('common.approved_path_required')
    })
  })

  it('sync.writeState approves a new workspace root and a Space directory outside it before pty.spawn', async () => {
    await withFixture(async (fixture, freshRoot) => {
      const spaceDirectory = await realpath(await mkdtemp(join(tmpdir(), 'opencove-space-dir-')))
      const state = createMinimalState(freshRoot, 'ws-1', 'space-1')
      state.workspaces[0]!.spaces[0]!.directoryPath = spaceDirectory

      const written = await invoke(fixture.baseUrl, 'test-token', {
        kind: 'command',
        id: 'sync.writeState',
        payload: { state },
      })
      expect(written.status, JSON.stringify(written.data)).toBe(200)

      const spawned = await spawnIn(fixture, freshRoot)
      expect((spawned.data as { ok?: boolean }).ok, JSON.stringify(spawned.data)).toBe(true)
      const inSpace = await spawnIn(fixture, spaceDirectory)
      expect((inSpace.data as { ok?: boolean }).ok, JSON.stringify(inSpace.data)).toBe(true)
    })
  })

  it('sync.writeWorkspaceStateRaw approves a new workspace root before pty.spawn', async () => {
    await withFixture(async (fixture, freshRoot) => {
      const raw = JSON.stringify(createMinimalState(freshRoot, 'ws-1', 'space-1'))
      const written = await invoke(fixture.baseUrl, 'test-token', {
        kind: 'command',
        id: 'sync.writeWorkspaceStateRaw',
        payload: { raw },
      })
      expect(written.status, JSON.stringify(written.data)).toBe(200)

      const spawned = await spawnIn(fixture, freshRoot)
      expect((spawned.data as { ok?: boolean }).ok, JSON.stringify(spawned.data)).toBe(true)
    })
  })

  it('does not approve anything for a raw write that is not workspace state', async () => {
    await withFixture(async (fixture, freshRoot) => {
      await invoke(fixture.baseUrl, 'test-token', {
        kind: 'command',
        id: 'sync.writeWorkspaceStateRaw',
        payload: { raw: JSON.stringify({ workspaces: [{ path: freshRoot }] }) },
      })
      await invoke(fixture.baseUrl, 'test-token', {
        kind: 'command',
        id: 'sync.writeWorkspaceStateRaw',
        payload: { raw: '{not json' },
      })

      const refused = await spawnIn(fixture, freshRoot)
      expect(JSON.stringify(refused.data)).toContain('common.approved_path_required')
    })
  })

  it('session.prepareOrRevive reports an unapproved root as a typed issue, then starts the terminal once approved', async () => {
    const store = createInMemoryPersistenceStore()
    await withFixture(async (fixture, freshRoot) => {
      const prepare = async () => {
        const prepared = await invoke(fixture.baseUrl, 'test-token', {
          kind: 'command',
          id: 'session.prepareOrRevive',
          payload: { workspaceId: 'ws-1', nodeIds: ['terminal-1'] },
        })
        return (
          prepared.data as {
            value?: {
              nodes?: Array<{
                executionDirectory?: string | null
                sessionId?: string
                lastError?: string | null
                recoveryIssue?: string | null
              }>
            }
          }
        ).value?.nodes?.[0]
      }

      const refused = await prepare()
      expect(refused?.sessionId).toBe('')
      expect(refused?.recoveryIssue).toBe('approved_path_required')
      expect(refused?.lastError ?? null).toBeNull()
      // The refused folder travels with the issue: the window shows it and approves exactly it.
      expect(refused?.executionDirectory).toBe(freshRoot)

      const approved = await invoke(fixture.baseUrl, 'test-token', {
        kind: 'command',
        id: 'workspace.approveRoot',
        payload: { path: freshRoot },
      })
      expect((approved.data as { ok?: boolean }).ok, JSON.stringify(approved.data)).toBe(true)

      const started = await prepare()
      expect(started?.sessionId).toBe('test-session')
      expect(started?.recoveryIssue ?? null).toBeNull()
    }, store)
  })

  it('keeps any other launch failure as its own lastError, with no approval issue', async () => {
    const store = createInMemoryPersistenceStore()
    await withFixture(
      async (fixture, freshRoot) => {
        await invoke(fixture.baseUrl, 'test-token', {
          kind: 'command',
          id: 'workspace.approveRoot',
          payload: { path: freshRoot },
        })

        const prepared = await invoke(fixture.baseUrl, 'test-token', {
          kind: 'command',
          id: 'session.prepareOrRevive',
          payload: { workspaceId: 'ws-1', nodeIds: ['terminal-1'] },
        })
        const node = (
          prepared.data as {
            value?: {
              nodes?: Array<{
                sessionId?: string
                lastError?: string | null
                recoveryIssue?: string | null
              }>
            }
          }
        ).value?.nodes?.[0]

        expect(node?.sessionId).toBe('')
        expect(node?.recoveryIssue ?? null).toBeNull()
        expect(node?.lastError).toContain('Terminal launch failed')
      },
      store,
      async () => {
        throw new Error('shell is missing')
      },
    )
  })

  it('names the workspace folder as the refused folder when the node has no directory of its own', async () => {
    const store = createInMemoryPersistenceStore()
    await withFixture(
      async (fixture, freshRoot) => {
        const prepared = await invoke(fixture.baseUrl, 'test-token', {
          kind: 'command',
          id: 'session.prepareOrRevive',
          payload: { workspaceId: 'ws-1', nodeIds: ['terminal-1'] },
        })
        const node = (
          prepared.data as {
            value?: {
              nodes?: Array<{ recoveryIssue?: string | null; executionDirectory?: string | null }>
            }
          }
        ).value?.nodes?.[0]

        expect(node?.recoveryIssue).toBe('approved_path_required')
        expect(node?.executionDirectory).toBe(freshRoot)
      },
      store,
      undefined,
      true,
    )
  })
})
