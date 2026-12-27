// @vitest-environment node

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import WebSocket from 'ws'
import { expect, it } from 'vitest'
import { registerControlSurfaceHttpServer } from '../../../src/app/main/controlSurface/controlSurfaceHttpServer'
import type { ControlSurfacePtyRuntime } from '../../../src/app/main/controlSurface/handlers/sessionPtyRuntime'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import { createPersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import {
  createMinimalState,
  invoke,
  safeRemoveDirectory,
  sendJson,
  toWsUrl,
  waitForCondition,
  waitForMessage,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'
import { describeWithElectronNativeModules } from '../electronNativeSuite'

describeWithElectronNativeModules('Control Surface terminal recovery durability', () => {
  it('binds persisted terminal nodes and flushes worker-owned output before shutdown', async () => {
    const userDataPath = await mkdtemp(join(tmpdir(), 'opencove-terminal-recovery-'))
    const workspacePath = await mkdtemp(join(tmpdir(), 'opencove-terminal-recovery-workspace-'))
    const dbPath = resolve(userDataPath, 'opencove.db')
    const approvedWorkspaces = createApprovedWorkspaceStoreForPath(
      resolve(userDataPath, 'approved-workspaces.json'),
    )
    await approvedWorkspaces.registerRoot(workspacePath)

    let emitData: ((event: { sessionId: string; data: string }) => void) | null = null
    let resolveResize: (() => void) | null = null
    let notifyResizeStarted: (() => void) | null = null
    const resizeStarted = new Promise<void>(resolvePromise => {
      notifyResizeStarted = resolvePromise
    })
    const ptyRuntime: ControlSurfacePtyRuntime = {
      spawnSession: async () => ({ sessionId: 'terminal-recovery-session' }),
      write: (sessionId, data) => {
        emitData?.({ sessionId, data })
      },
      resize: async input =>
        await new Promise(resolvePromise => {
          notifyResizeStarted?.()
          resolveResize = () => {
            resolvePromise({
              sessionId: input.sessionId,
              operationId: input.operationId ?? 'test-resize',
              status: 'accepted',
              changed: true,
              geometry: { cols: input.cols, rows: input.rows, revision: 1 },
              authority: null,
            })
          }
        }),
      kill: () => undefined,
      onData: listener => {
        emitData = listener
        return () => {
          emitData = null
        }
      },
      onExit: () => () => undefined,
    }
    const server = registerControlSurfaceHttpServer({
      userDataPath,
      dbPath,
      hostname: '127.0.0.1',
      port: 0,
      token: 'terminal-recovery-token',
      approvedWorkspaces,
      ptyRuntime,
    })

    try {
      const info = await server.ready
      const baseUrl = `http://${info.hostname}:${info.port}`
      const wsUrl = toWsUrl(baseUrl, '/pty', { token: 'terminal-recovery-token' })
      const workspaceId = randomUUID()
      const spaceId = randomUUID()
      const state = createMinimalState(workspacePath, workspaceId, spaceId)
      state.workspaces[0]!.spaces[0]!.nodeIds = ['terminal-recovery-node']
      state.workspaces[0]!.nodes = [
        {
          id: 'terminal-recovery-node',
          sessionId: null,
          title: 'Shell',
          position: { x: 0, y: 0 },
          width: 520,
          height: 360,
          kind: 'terminal',
          profileId: null,
          runtimeKind: 'posix',
          terminalGeometry: { cols: 80, rows: 24 },
          status: null,
          startedAt: null,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          executionDirectory: workspacePath,
          expectedDirectory: workspacePath,
          agent: null,
          task: null,
        },
      ]
      const initialWrite = await invoke(baseUrl, 'terminal-recovery-token', {
        kind: 'command',
        id: 'sync.writeState',
        payload: { state },
      })
      expect(initialWrite.status).toBe(200)
      const baseRevision = (initialWrite.data as { value?: { revision?: number } }).value?.revision
      const legacyWrite = await invoke(baseUrl, 'terminal-recovery-token', {
        kind: 'command',
        id: 'sync.writeNodeScrollback',
        payload: { nodeId: 'terminal-recovery-node', scrollback: 'LEGACY_HISTORY\r\n' },
      })
      expect(legacyWrite.status).toBe(200)

      const spawn = await invoke(baseUrl, 'terminal-recovery-token', {
        kind: 'command',
        id: 'pty.spawn',
        payload: {
          cwd: workspacePath,
          command: process.execPath,
          args: ['-e', ''],
          cols: 80,
          rows: 24,
        },
      })
      expect(spawn.status).toBe(200)
      const sessionId = (spawn.data as { value?: { sessionId?: string } }).value?.sessionId
      expect(sessionId).toBe('terminal-recovery-session')

      state.workspaces[0]!.nodes[0]!.sessionId = sessionId
      const nodeWrite = await invoke(baseUrl, 'terminal-recovery-token', {
        kind: 'command',
        id: 'sync.writeState',
        payload: { state, baseRevision },
      })
      expect(nodeWrite.status, JSON.stringify(nodeWrite.data)).toBe(200)

      const staleRendererWrite = await invoke(baseUrl, 'terminal-recovery-token', {
        kind: 'command',
        id: 'sync.writeNodeScrollback',
        payload: { nodeId: 'terminal-recovery-node', scrollback: 'STALE_RENDERER_CACHE' },
      })
      expect(staleRendererWrite.status).toBe(200)

      emitData?.({ sessionId: sessionId!, data: 'WORKER_OWNED_OUTPUT\r\n' })
      const controller = new WebSocket(wsUrl, 'opencove-pty.v1')
      await new Promise<void>((resolvePromise, rejectPromise) => {
        controller.once('open', resolvePromise)
        controller.once('error', rejectPromise)
      })
      sendJson(controller, { type: 'hello', protocolVersion: 1, client: { kind: 'cli' } })
      await waitForMessage(controller, (message): message is { type: string } =>
        Boolean(
          message &&
          typeof message === 'object' &&
          (message as { type?: unknown }).type === 'hello_ack',
        ),
      )
      sendJson(controller, { type: 'attach', sessionId, role: 'controller' })
      await waitForMessage(controller, (message): message is { type: string } =>
        Boolean(
          message &&
          typeof message === 'object' &&
          (message as { type?: unknown }).type === 'attached',
        ),
      )
      sendJson(controller, {
        type: 'resize',
        sessionId,
        cols: 120,
        rows: 40,
        reason: 'frame_commit',
        operationId: 'shutdown-racing-resize',
      })
      await resizeStarted
      const queuedWriteToken = 'QUEUED_WRITE_AFTER_PENDING_RESIZE\r\n'
      sendJson(controller, { type: 'write', sessionId, data: queuedWriteToken })
      // Shutdown freezes ingress, so the write must reach the server first. One connection parses
      // frames in order: the pong proves the write frame was handled. A single setImmediate does not
      // wait for loopback I/O and let shutdown drop the write in about a third of local runs.
      await new Promise<void>(resolvePromise => {
        controller.once('pong', () => resolvePromise())
        controller.ping()
      })

      let disposeResolved = false
      const dispose = server.dispose().then(() => {
        disposeResolved = true
      })
      await Promise.resolve()
      expect(disposeResolved).toBe(false)
      resolveResize?.()
      await dispose

      const db = new Database(dbPath, { readonly: true })
      try {
        const row = db
          .prepare(
            `SELECT generation, checkpoint_revision, presentation_json, raw_tail
             FROM terminal_recovery_records WHERE node_id = ?`,
          )
          .get('terminal-recovery-node') as
          | {
              generation: number
              checkpoint_revision: number
              presentation_json: string
              raw_tail: string
            }
          | undefined
        expect(row?.generation).toBe(1)
        expect(row?.checkpoint_revision).toBeGreaterThanOrEqual(2)
        expect(row?.presentation_json).toContain('WORKER_OWNED_OUTPUT')
        expect(row?.presentation_json).toContain('LEGACY_HISTORY')
        expect(row?.raw_tail).not.toContain('LEGACY_HISTORY')
        expect(row?.raw_tail).toContain('WORKER_OWNED_OUTPUT')
        expect(row?.presentation_json).toContain('QUEUED_WRITE_AFTER_PENDING_RESIZE')
        expect(row?.raw_tail).toContain('QUEUED_WRITE_AFTER_PENDING_RESIZE')
        expect(row?.raw_tail).not.toContain('STALE_RENDERER_CACHE')
        const presentation = JSON.parse(row?.presentation_json ?? 'null') as {
          cols?: unknown
          rows?: unknown
          geometryRevision?: unknown
        } | null
        expect(presentation).toMatchObject({ cols: 120, rows: 40, geometryRevision: 1 })
      } finally {
        db.close()
      }

      const reopenedStore = await createPersistenceStore({ dbPath })
      try {
        const recoveredScrollback = await reopenedStore.readNodeScrollback('terminal-recovery-node')
        expect(recoveredScrollback).toContain('LEGACY_HISTORY')
        expect(recoveredScrollback).toContain('WORKER_OWNED_OUTPUT')
      } finally {
        reopenedStore.dispose()
      }
    } finally {
      await server.dispose()
      await safeRemoveDirectory(userDataPath)
      await safeRemoveDirectory(workspacePath)
    }
  })

  // #919: the Worker is the only writer of a plain terminal's durable scrollback from the first
  // committed state that binds it, whichever process committed that state.
  describe(
    'Worker-owned scrollback for terminals no renderer saved (#919)',
    { timeout: 30_000 },
    () => {
      type Harness = Awaited<ReturnType<typeof startWorker>>

      async function startWorker() {
        const userDataPath = await mkdtemp(join(tmpdir(), 'opencove-scrollback-owner-'))
        const workspacePath = await mkdtemp(join(tmpdir(), 'opencove-scrollback-owner-ws-'))
        const dbPath = resolve(userDataPath, 'opencove.db')
        const approvedWorkspaces = createApprovedWorkspaceStoreForPath(
          resolve(userDataPath, 'approved-workspaces.json'),
        )
        await approvedWorkspaces.registerRoot(workspacePath)
        const dataListeners = new Set<(event: { sessionId: string; data: string }) => void>()
        const exitListeners = new Set<(event: { sessionId: string; exitCode: number }) => void>()
        let spawnCount = 0
        const ptyRuntime: ControlSurfacePtyRuntime = {
          spawnSession: async () => {
            const sessionId = `scrollback-owner-session-${++spawnCount}`
            return { sessionId }
          },
          write: () => undefined,
          resize: async input => ({
            sessionId: input.sessionId,
            operationId: input.operationId ?? 'test-resize',
            status: 'accepted',
            changed: true,
            geometry: { cols: input.cols, rows: input.rows, revision: 1 },
            authority: null,
          }),
          kill: () => undefined,
          onData: listener => {
            dataListeners.add(listener)
            return () => dataListeners.delete(listener)
          },
          onExit: listener => {
            exitListeners.add(listener)
            return () => exitListeners.delete(listener)
          },
        }
        const server = registerControlSurfaceHttpServer({
          userDataPath,
          dbPath,
          hostname: '127.0.0.1',
          port: 0,
          token: 'scrollback-owner-token',
          approvedWorkspaces,
          ptyRuntime,
        })
        const info = await server.ready
        const baseUrl = `http://${info.hostname}:${info.port}`
        const workspaceId = randomUUID()
        const spaceId = randomUUID()
        const state = createMinimalState(workspacePath, workspaceId, spaceId)
        const seeded = await invoke(baseUrl, 'scrollback-owner-token', {
          kind: 'command',
          id: 'sync.writeState',
          payload: { state },
        })
        expect(seeded.status, JSON.stringify(seeded.data)).toBe(200)
        const createTerminal = async () => {
          const created = await invoke(baseUrl, 'scrollback-owner-token', {
            kind: 'command',
            id: 'node.create',
            payload: { kind: 'terminal', space: { kind: 'spaceId', spaceId }, data: {} },
          })
          expect(created.status, JSON.stringify(created.data)).toBe(200)
          expect((created.data as { ok?: boolean }).ok, JSON.stringify(created.data)).toBe(true)
          const node = (created.data as { value: { node: { id: string } } }).value.node
          return node.id
        }
        /**
         * Spawns a session no node names yet, lets `during` run (output, exit), then commits a state
         * that binds it to a terminal node, as a client's save does.
         */
        const spawnThenCommit = async (
          during: (sessionId: string) => void,
          beforeCommit?: (nodeId: string) => Promise<void>,
        ) => {
          const spawned = await invoke(baseUrl, 'scrollback-owner-token', {
            kind: 'command',
            id: 'session.spawnTerminal',
            payload: { spaceId, cols: 80, rows: 24 },
          })
          expect(spawned.status, JSON.stringify(spawned.data)).toBe(200)
          const sessionId = (spawned.data as { value: { sessionId: string } }).value.sessionId
          during(sessionId)
          const nodeId = 'exited-before-commit-node'
          const bound = structuredClone(state)
          bound.workspaces[0]!.spaces[0]!.nodeIds = [nodeId]
          bound.workspaces[0]!.nodes = [
            {
              id: nodeId,
              sessionId,
              title: 'Shell',
              position: { x: 0, y: 0 },
              width: 520,
              height: 360,
              kind: 'terminal',
              profileId: null,
              runtimeKind: 'posix',
              terminalGeometry: { cols: 80, rows: 24 },
              status: 'running',
              startedAt: null,
              endedAt: null,
              exitCode: null,
              lastError: null,
              scrollback: null,
              executionDirectory: workspacePath,
              expectedDirectory: workspacePath,
              agent: null,
              task: null,
            },
          ] as never
          const current = await invoke(baseUrl, 'scrollback-owner-token', {
            kind: 'query',
            id: 'sync.state',
            payload: null,
          })
          const revision = (current.data as { value: { revision: number } }).value.revision
          const commit = (next: typeof state, extra: Record<string, unknown>) =>
            invoke(baseUrl, 'scrollback-owner-token', {
              kind: 'command',
              id: 'sync.writeState',
              payload: { state: next, ...extra },
            })
          await beforeCommit?.(nodeId)
          const committed = await commit(bound, { baseRevision: revision })
          expect(committed.status, JSON.stringify(committed.data)).toBe(200)
          return nodeId
        }
        const readRecord = (nodeId: string) => {
          const db = new Database(dbPath, { readonly: true })
          try {
            return db
              .prepare(
                `SELECT generation, presentation_json, raw_tail
               FROM terminal_recovery_records WHERE node_id = ?`,
              )
              .get(nodeId) as
              | { generation: number; presentation_json: string; raw_tail: string }
              | undefined
          } finally {
            db.close()
          }
        }
        return {
          server,
          baseUrl,
          dbPath,
          state,
          workspaceId,
          spaceId,
          createTerminal,
          spawnThenCommit,
          readRecord,
          emitData: (sessionId: string, data: string) =>
            dataListeners.forEach(listener => listener({ sessionId, data })),
          emitExit: (sessionId: string, exitCode: number) =>
            exitListeners.forEach(listener => listener({ sessionId, exitCode })),
          cleanup: async () => {
            await server.dispose()
            await safeRemoveDirectory(userDataPath)
            await safeRemoveDirectory(workspacePath)
          },
        }
      }

      /** Polls briefly: a missing record ends the wait and fails the assertion below it. */
      async function waitForRecord(worker: Harness, nodeId: string): Promise<void> {
        await waitForCondition(async () => worker.readRecord(nodeId) !== undefined, {
          timeoutMs: 4_000,
        }).catch(() => undefined)
        expect(
          worker.readRecord(nodeId),
          `terminal_recovery_records row for ${nodeId}`,
        ).toBeDefined()
      }

      async function readScrollbackAfterRestart(worker: Harness, nodeId: string) {
        await worker.server.dispose()
        const reopened = await createPersistenceStore({ dbPath: worker.dbPath })
        try {
          return await reopened.readNodeScrollback(nodeId)
        } finally {
          reopened.dispose()
        }
      }

      it('records a node.create terminal with no renderer, and its output survives a restart', async () => {
        const worker = await startWorker()
        try {
          const nodeId = await worker.createTerminal()
          await waitForRecord(worker, nodeId)
          worker.emitData('scrollback-owner-session-1', 'CLI_TERMINAL_OUTPUT\r\n')

          const restored = await readScrollbackAfterRestart(worker, nodeId)
          expect(restored).toContain('CLI_TERMINAL_OUTPUT')
          expect(worker.readRecord(nodeId)?.generation).toBe(1)
        } finally {
          await worker.cleanup()
        }
      })

      it('records the final frame of a terminal whose command exited before any commit named it', async () => {
        const worker = await startWorker()
        try {
          // An exit inside spawnSession is a failed spawn, so the command exits after the spawn
          // returns and before any state names the session.
          const nodeId = await worker.spawnThenCommit(sessionId => {
            worker.emitData(sessionId, 'FINAL_FRAME_BEFORE_COMMIT\r\n')
            worker.emitExit(sessionId, 0)
          })
          // sync.writeState returns once the commit is reconciled: no polling.
          expect(
            worker.readRecord(nodeId),
            `row for ${nodeId} right after the awaited sync.writeState`,
          ).toBeDefined()

          const restored = await readScrollbackAfterRestart(worker, nodeId)
          expect(restored).toContain('FINAL_FRAME_BEFORE_COMMIT')
        } finally {
          await worker.cleanup()
        }
      })

      it('does not duplicate output that an older renderer uploaded before the first reservation (#924)', async () => {
        const worker = await startWorker()
        try {
          const nodeId = await worker.spawnThenCommit(
            sessionId => {
              worker.emitData(sessionId, 'EARLY_UPLOAD_MARKER\r\n')
            },
            async nodeIdToUpload => {
              // A renderer from before #919 uploads its buffer before its first save lands.
              const upload = await invoke(worker.baseUrl, 'scrollback-owner-token', {
                kind: 'command',
                id: 'sync.writeNodeScrollback',
                payload: { nodeId: nodeIdToUpload, scrollback: 'EARLY_UPLOAD_MARKER\r\n' },
              })
              expect(upload.status).toBe(200)
            },
          )
          await waitForRecord(worker, nodeId)

          const restored = await readScrollbackAfterRestart(worker, nodeId)
          expect((restored ?? '').split('EARLY_UPLOAD_MARKER').length - 1).toBe(1)
        } finally {
          await worker.cleanup()
        }
      })

      it('does not recreate a record for a node a later commit removed', async () => {
        const worker = await startWorker()
        try {
          const nodeId = await worker.createTerminal()
          const readState = async () => {
            const current = await invoke(worker.baseUrl, 'scrollback-owner-token', {
              kind: 'query',
              id: 'sync.state',
              payload: null,
            })
            return (current.data as { value: { revision: number; state: typeof worker.state } })
              .value
          }
          // A renderer-style save of the unchanged document: the record exists on every build.
          const saved = await readState()
          await invoke(worker.baseUrl, 'scrollback-owner-token', {
            kind: 'command',
            id: 'sync.writeState',
            payload: { state: saved.state, baseRevision: saved.revision },
          })
          await waitForRecord(worker, nodeId)

          const { revision, state } = await readState()
          state.workspaces[0]!.nodes = []
          state.workspaces[0]!.spaces[0]!.nodeIds = []
          const removed = await invoke(worker.baseUrl, 'scrollback-owner-token', {
            kind: 'command',
            id: 'sync.writeState',
            payload: { state, baseRevision: revision, allowEmptyWorkspaceOverwrite: true },
          })
          expect(removed.status, JSON.stringify(removed.data)).toBe(200)
          // A second commit after the removal must not resurrect the record.
          const again = await readState()
          await invoke(worker.baseUrl, 'scrollback-owner-token', {
            kind: 'command',
            id: 'sync.writeState',
            payload: { state: again.state, baseRevision: again.revision },
          })

          // Settled by the awaited writes above; dispose drains whatever else is scheduled, so the
          // absence below is final and not merely early.
          const afterRestart = await readScrollbackAfterRestart(worker, nodeId)
          expect(worker.readRecord(nodeId)).toBeUndefined()
          expect(afterRestart).toBeNull()
        } finally {
          await worker.cleanup()
        }
      })

      it('shutdown lands a reconciliation scheduled by a commit that did not await it', async () => {
        const worker = await startWorker()
        try {
          // node.create does not wait for the reservation, so it can still be pending here.
          const nodeId = await worker.createTerminal()
          worker.emitData('scrollback-owner-session-1', 'SHUTDOWN_RACE_OUTPUT\r\n')

          const restored = await readScrollbackAfterRestart(worker, nodeId)

          expect(worker.readRecord(nodeId)?.generation).toBe(1)
          expect(restored).toContain('SHUTDOWN_RACE_OUTPUT')
        } finally {
          await worker.cleanup()
        }
      })

      it('advertises terminalScrollbackCheckpointV1 while recovery is available', async () => {
        const worker = await startWorker()
        try {
          const capabilities = await invoke(worker.baseUrl, 'scrollback-owner-token', {
            kind: 'query',
            id: 'system.capabilities',
            payload: null,
          })
          expect(capabilities.data).toMatchObject({
            ok: true,
            value: { features: { terminalScrollbackCheckpointV1: true } },
          })
        } finally {
          await worker.cleanup()
        }
      })
    },
  )
})
