// @vitest-environment node

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import { describe, expect, it } from 'vitest'
import { registerControlSurfaceHttpServer } from '../../../src/app/main/controlSurface/controlSurfaceHttpServer'
import type { ControlSurfacePtyRuntime } from '../../../src/app/main/controlSurface/handlers/sessionPtyRuntime'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
  disposeAndCleanup,
  invoke,
  sendJson,
  toWsUrl,
  waitForCondition,
  waitForMessage,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

type StoredNode = { id: string; terminalGeometry?: { cols: number; rows: number } | null }

async function setup(timing: { trailingMs: number; maxWaitMs: number }) {
  const userDataPath = await mkdtemp(join(tmpdir(), 'opencove-geometry-record-'))
  const workspacePath = await mkdtemp(join(tmpdir(), 'opencove-geometry-record-workspace-'))
  const connectionFileName = 'control-surface.geometry.test.json'
  const approvedWorkspaces = createApprovedWorkspaceStoreForPath(
    resolve(userDataPath, 'approved-workspaces.json'),
  )
  await approvedWorkspaces.registerRoot(workspacePath)
  const inner = createInMemoryPersistenceStore()
  // A closed store refuses every read and write, as the real one does: ordering is enforced, not assumed.
  let closed = false
  const refuse = async (): Promise<never> => {
    throw new Error('store is closed')
  }
  const store: typeof inner = {
    ...inner,
    readAppState: async () => (closed ? await refuse() : await inner.readAppState()),
    readAppStateRevision: async () =>
      closed ? await refuse() : await inner.readAppStateRevision(),
    writeAppState: async (...args) =>
      closed ? await refuse() : await inner.writeAppState(...args),
    dispose: () => {
      closed = true
      inner.dispose()
    },
  }
  const ptyRuntime: ControlSurfacePtyRuntime = {
    spawnSession: async () => ({ sessionId: 'geometry-session' }),
    write: () => undefined,
    resize: async input => ({
      sessionId: input.sessionId,
      operationId: input.operationId ?? 'operation',
      status: 'accepted',
      changed: true,
      geometry: { cols: input.cols, rows: input.rows, revision: null },
      authority: null,
    }),
    kill: () => undefined,
    onData: () => () => undefined,
    onExit: () => () => undefined,
  }
  const server = registerControlSurfaceHttpServer({
    userDataPath,
    hostname: '127.0.0.1',
    port: 0,
    token: 'test-token',
    connectionFileName,
    approvedWorkspaces,
    createPersistenceStore: async () => store,
    ptyRuntime,
    terminalGeometryTiming: timing,
  })
  const info = await server.ready
  const baseUrl = `http://${info.hostname}:${info.port}`
  const workspaceId = randomUUID()
  const spaceId = randomUUID()
  const initial = createMinimalState(workspacePath, workspaceId, spaceId)
  const seeded = await invoke(baseUrl, 'test-token', {
    kind: 'command',
    id: 'sync.writeState',
    payload: { state: initial },
  })
  expect(seeded.status, JSON.stringify(seeded.data)).toBe(200)
  const spawned = await invoke(baseUrl, 'test-token', {
    kind: 'command',
    id: 'session.spawnTerminal',
    payload: { spaceId, cols: 80, rows: 24 },
  })
  expect(spawned.data.ok, JSON.stringify(spawned.data)).toBe(true)
  const sessionId = spawned.data.value?.sessionId as string
  // A client-style commit binds the live session to a terminal node, without any geometry.
  const bound = await invoke(baseUrl, 'test-token', {
    kind: 'command',
    id: 'sync.writeState',
    payload: {
      baseRevision: await store.readAppStateRevision(),
      state: {
        ...initial,
        workspaces: [
          {
            ...initial.workspaces[0],
            spaces: [{ ...initial.workspaces[0].spaces[0], nodeIds: ['terminal'] }],
            nodes: [
              {
                id: 'terminal',
                kind: 'terminal',
                title: 'Terminal',
                sessionId,
                status: 'running',
                position: { x: 0, y: 0 },
                width: 460,
                height: 300,
              },
            ],
          },
        ],
      },
    },
  })
  expect(bound.status, JSON.stringify(bound.data)).toBe(200)
  expect((bound.data as { ok?: boolean }).ok, JSON.stringify(bound.data)).toBe(true)

  const socket = new WebSocket(toWsUrl(baseUrl, '/pty', { token: 'test-token' }), 'opencove-pty.v1')
  await new Promise<void>((resolvePromise, rejectPromise) => {
    socket.once('open', resolvePromise)
    socket.once('error', rejectPromise)
  })
  sendJson(socket, { type: 'hello', protocolVersion: 1, client: { kind: 'cli' } })
  const ack = await waitForMessage(socket, message => message && message.type === 'hello_ack')
  // A client of 0.6.0 or 0.7.0 waits for the result of its own resize only when it finds this.
  expect(ack).toMatchObject({ capabilities: { geometryCommitAck: 1 } })
  sendJson(socket, { type: 'attach', sessionId, role: 'controller' })
  await waitForMessage(
    socket,
    message => message && message.type === 'attached' && message.sessionId === sessionId,
  )
  // Resolves once the hub has committed and broadcast the size, so a test never sleeps for it.
  const resize = async (cols: number, rows: number) => {
    const committed = waitForMessage(
      socket,
      message => message && message.type === 'geometry' && message.cols === cols,
    )
    sendJson(socket, { type: 'resize', sessionId, cols, rows, reason: 'frame_commit' })
    await committed
  }
  const recorded = async (): Promise<StoredNode['terminalGeometry']> => {
    const state = (await inner.readAppState()) as { workspaces: { nodes: StoredNode[] }[] }
    return state.workspaces[0].nodes[0].terminalGeometry
  }
  return {
    server,
    socket,
    resize,
    recorded,
    revision: async () => await inner.readAppStateRevision(),
    cleanup: async () =>
      await disposeAndCleanup({
        server,
        userDataPath,
        connectionFilePath: resolve(userDataPath, connectionFileName),
        baseUrl,
      }),
  }
}

describe('Control Surface records committed terminal geometry (#913)', () => {
  it('ends a stream resize with the node geometry in the store, written by the Worker', async () => {
    const t = await setup({ trailingMs: 1_000, maxWaitMs: 5_000 })
    try {
      const before = await t.revision()
      await t.resize(100, 32)
      await t.resize(120, 40)
      await waitForCondition(async () => (await t.recorded())?.cols === 120, { timeoutMs: 10_000 })

      expect(await t.recorded()).toEqual({ cols: 120, rows: 40 })
      // Two commits of one burst are one revision bump.
      expect(await t.revision()).toBe(before + 1)
    } finally {
      t.socket.close()
      await t.cleanup()
    }
  })

  it('flushes a pending geometry on graceful shutdown, before the store closes', async () => {
    // The quiet period is far longer than the test, so only the shutdown flush can record the size.
    const t = await setup({ trailingMs: 600_000, maxWaitMs: 600_000 })
    try {
      await t.resize(132, 44)
      expect(await t.recorded()).toBeUndefined()
      t.socket.close()
      t.server.dispose()
      await waitForCondition(async () => (await t.recorded())?.cols === 132, { timeoutMs: 10_000 })

      expect(await t.recorded()).toEqual({ cols: 132, rows: 44 })
    } finally {
      await t.cleanup()
    }
  })
})
