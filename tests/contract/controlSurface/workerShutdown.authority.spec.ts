// @vitest-environment node
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpRequestHandler } from '../../../src/app/main/controlSurface/controlSurfaceHttpRequestHandler'
import type { ControlSurfaceHttpRequestHandlerDeps } from '../../../src/app/main/controlSurface/controlSurfaceHttpRequestHandler'
import { registerWorkerShutdownHandlers } from '../../../src/app/main/controlSurface/handlers/workerShutdownHandlers'
import { registerControlSurfaceHttpServer } from '../../../src/app/main/controlSurface/controlSurfaceHttpServer'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import { WebSessionManager } from '../../../src/app/main/controlSurface/http/webSessionManager'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import { createInMemoryPersistenceStore } from './controlSurfaceHttpServer.sessionStreaming.testUtils'

const ctx = { now: () => new Date(), capabilities: {} } as never
const flushImmediates = async () => await new Promise<void>(done => setImmediate(done))

describe('worker.shutdown handler', () => {
  it('acknowledges first and requests shutdown only after the acknowledgement can flush', async () => {
    const requestShutdown = vi.fn()
    const surface = createControlSurface()
    registerWorkerShutdownHandlers(surface, { requestShutdown })
    const result = await surface.invoke(
      { ...ctx, requestAuth: { kind: 'bearer' } },
      { kind: 'command', id: 'worker.shutdown', payload: null },
    )
    expect(result).toEqual({ __opencoveControlEnvelope: true, ok: true, value: { ok: true } })
    expect(requestShutdown).not.toHaveBeenCalled()
    await flushImmediates()
    expect(requestShutdown).toHaveBeenCalledTimes(1)
  })

  it('refuses an in-process caller that did not authenticate with the owner bearer', async () => {
    const requestShutdown = vi.fn()
    const surface = createControlSurface()
    registerWorkerShutdownHandlers(surface, { requestShutdown })
    for (const requestAuth of [
      undefined,
      { kind: 'cookie', webSessionGeneration: 1 },
      { kind: 'query_token' },
    ] as const) {
      const result = await surface.invoke(
        { ...ctx, requestAuth },
        { kind: 'command', id: 'worker.shutdown', payload: null },
      )
      expect(result).toMatchObject({ ok: false, error: { code: 'control_surface.unauthorized' } })
    }
    await flushImmediates()
    expect(requestShutdown).not.toHaveBeenCalled()
  })
})

describe('worker.shutdown authority over HTTP', () => {
  it('lets only the owner bearer reach it; a session grant is refused and the Worker keeps running', async () => {
    const requestShutdown = vi.fn()
    const surface = createControlSurface()
    registerWorkerShutdownHandlers(surface, { requestShutdown })
    const sessionGrants = new SessionGrantRegistry(() => true)
    const { token: grantToken } = sessionGrants.issue({
      projectId: 'p',
      spaceId: 's',
      nodeId: 'n',
      sessionId: 'session',
    })
    const handler = createControlSurfaceHttpRequestHandler({
      controlSurface: surface,
      token: 'owner-token',
      sessionGrants,
      webSessions: new WebSessionManager(),
      ctx: { now: () => new Date(), capabilities: {} },
      isRuntimeClosed: () => false,
      getWebAccessPolicy: () => ({ enabled: false, passwordRequired: false }),
      getPersistenceStore: vi.fn(async () => ({ readAppStateRevision: async () => 0 })),
    } as unknown as ControlSurfaceHttpRequestHandlerDeps)
    const server = createServer((req, res) => {
      void handler({
        req,
        res,
        listenerSyncClients: new Set(),
        listener: {
          role: 'private',
          hostname: '127.0.0.1',
          bindHostname: '127.0.0.1',
          port: 0,
          enableWebShell: false,
          webUiPasswordHash: null,
          webUiAuthRevision: 0,
          isWebUiAuthRevisionCurrent: () => true,
        },
      })
    })
    try {
      await new Promise<void>((resolveListen, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolveListen)
      })
      const address = server.address()
      if (!address || typeof address === 'string') {
        throw new Error('Missing address')
      }
      const call = async (authorization: string | null) =>
        await fetch(`http://127.0.0.1:${address.port}/invoke`, {
          method: 'POST',
          headers: {
            ...(authorization ? { authorization } : {}),
            'content-type': 'application/json',
          },
          body: JSON.stringify({ kind: 'command', id: 'worker.shutdown', payload: null }),
        })

      // Every refused caller, one at a time: none may start a shutdown.
      const grant = await call(`Bearer ${grantToken}`)
      expect(grant.status).toBe(403)
      expect(await grant.json()).toMatchObject({ ok: false, error: { code: 'common.forbidden' } })
      expect((await call('Bearer not-a-token')).status).toBe(401)
      expect((await call(null)).status).toBe(401)
      await flushImmediates()
      expect(requestShutdown).not.toHaveBeenCalled()

      const owner = await call('Bearer owner-token')
      expect(owner.status).toBe(200)
      expect(await owner.json()).toMatchObject({ ok: true, value: { ok: true } })
      await flushImmediates()
      expect(requestShutdown).toHaveBeenCalledTimes(1)
    } finally {
      await new Promise<void>(resolveClose => server.close(() => resolveClose()))
    }
  })

  it('refuses even the owner bearer on a web-role listener', async () => {
    const requestShutdown = vi.fn()
    const surface = createControlSurface()
    registerWorkerShutdownHandlers(surface, { requestShutdown })
    const handler = createControlSurfaceHttpRequestHandler({
      controlSurface: surface,
      token: 'owner-token',
      webSessions: new WebSessionManager(),
      ctx: { now: () => new Date(), capabilities: {} },
      isRuntimeClosed: () => false,
      getWebAccessPolicy: () => ({ enabled: true, passwordRequired: false }),
      getPersistenceStore: vi.fn(async () => ({ readAppStateRevision: async () => 0 })),
    } as unknown as ControlSurfaceHttpRequestHandlerDeps)
    const server = createServer((req, res) => {
      void handler({
        req,
        res,
        listenerSyncClients: new Set(),
        listener: {
          role: 'web',
          hostname: '127.0.0.1',
          bindHostname: '127.0.0.1',
          port: 0,
          enableWebShell: true,
          webUiPasswordHash: null,
          webUiAuthRevision: 0,
          isWebUiAuthRevisionCurrent: () => true,
        },
      })
    })
    try {
      await new Promise<void>((resolveListen, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolveListen)
      })
      const address = server.address()
      if (!address || typeof address === 'string') {
        throw new Error('Missing address')
      }
      const response = await fetch(`http://127.0.0.1:${address.port}/invoke`, {
        method: 'POST',
        headers: { authorization: 'Bearer owner-token', 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'command', id: 'worker.shutdown', payload: null }),
      })
      expect(response.status).toBe(403)
      await flushImmediates()
      expect(requestShutdown).not.toHaveBeenCalled()
    } finally {
      await new Promise<void>(resolveClose => server.close(() => resolveClose()))
    }
  })

  it('still serves the owner during managed-runtime maintenance, while other work is refused', async () => {
    const userDataPath = await mkdtemp(join(tmpdir(), 'opencove-worker-shutdown-maint-'))
    const requestWorkerShutdown = vi.fn()
    const server = registerControlSurfaceHttpServer({
      userDataPath,
      hostname: '127.0.0.1',
      port: 0,
      token: 'owner-token',
      connectionFileName: 'worker-shutdown.maintenance.test.json',
      approvedWorkspaces: createApprovedWorkspaceStoreForPath(
        resolve(userDataPath, 'approved-workspaces.json'),
      ),
      createPersistenceStore: async () => createInMemoryPersistenceStore(),
      deploymentId: 'deployment-1',
      requestManagedShutdown: () => undefined,
      requestWorkerShutdown,
      ptyRuntime: {
        isIdle: () => true,
        spawnSession: async () => ({ sessionId: 'test-session' }),
        write: () => undefined,
        resize: () => undefined,
        kill: () => undefined,
        onData: () => () => undefined,
        onExit: () => () => undefined,
      },
    } as Parameters<typeof registerControlSurfaceHttpServer>[0])
    try {
      const info = await server.ready
      const post = async (kind: string, id: string, payload: unknown = null) =>
        (await (
          await fetch(`http://${info.hostname}:${info.port}/invoke`, {
            method: 'POST',
            headers: { authorization: 'Bearer owner-token', 'content-type': 'application/json' },
            body: JSON.stringify({ kind, id, payload }),
          })
        ).json()) as { ok: boolean; value?: { instanceId?: string } }
      const status = await post('query', 'worker.maintenance.status')
      const acquired = await post('command', 'worker.maintenance.acquire', {
        instanceId: status.value?.instanceId,
        lease: 'lease-1',
      })
      expect(acquired.ok).toBe(true)
      expect((await post('query', 'project.list')).ok).toBe(false)
      expect((await post('command', 'worker.shutdown')).ok).toBe(true)
      await vi.waitFor(() => expect(requestWorkerShutdown).toHaveBeenCalledTimes(1))
    } finally {
      server.dispose()
      await rm(userDataPath, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  it('is registered by the real server only when the Worker offers a stop, and never to a Web session', async () => {
    const userDataPath = await mkdtemp(join(tmpdir(), 'opencove-worker-shutdown-'))
    const requestWorkerShutdown = vi.fn()
    const approvedWorkspaces = createApprovedWorkspaceStoreForPath(
      resolve(userDataPath, 'approved-workspaces.json'),
    )
    const server = registerControlSurfaceHttpServer({
      userDataPath,
      hostname: '127.0.0.1',
      port: 0,
      token: 'owner-token',
      connectionFileName: 'worker-shutdown.test.json',
      approvedWorkspaces,
      createPersistenceStore: async () => createInMemoryPersistenceStore(),
      ptyRuntime: {
        spawnSession: async () => ({ sessionId: 'test-session' }),
        write: () => undefined,
        resize: () => undefined,
        kill: () => undefined,
        onData: () => () => undefined,
        onExit: () => () => undefined,
      },
      enableWebShell: true,
      requestWorkerShutdown,
    } as Parameters<typeof registerControlSurfaceHttpServer>[0])
    try {
      const info = await server.ready
      const baseUrl = `http://${info.hostname}:${info.port}`
      const post = async (headers: Record<string, string>, id: string, kind = 'command') =>
        await fetch(`${baseUrl}/invoke`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({
            kind,
            id,
            payload: id === 'worker.shutdown' ? null : { redirectPath: '/' },
          }),
        })

      const ticketResponse = await post(
        { authorization: 'Bearer owner-token' },
        'auth.issueWebSessionTicket',
        'query',
      )
      const ticket =
        ((await ticketResponse.json()) as { value?: { ticket?: string } }).value?.ticket ?? ''
      const claim = await fetch(`${baseUrl}/auth/claim?ticket=${encodeURIComponent(ticket)}`, {
        redirect: 'manual',
      })
      const cookie = claim.headers.get('set-cookie')?.split(';')[0] ?? ''
      expect(cookie).toMatch(/opencove_session_[a-f0-9]{16}=/)

      const web = await post({ cookie, origin: baseUrl }, 'worker.shutdown')
      expect(web.status).toBe(403)
      await flushImmediates()
      expect(requestWorkerShutdown).not.toHaveBeenCalled()

      const operations = await post(
        { authorization: 'Bearer owner-token' },
        'system.operations',
        'query',
      )
      const listed = ((await operations.json()) as { value: { operations: { id: string }[] } })
        .value
      expect(listed.operations.map(op => op.id)).toContain('worker.shutdown')

      const owner = await post({ authorization: 'Bearer owner-token' }, 'worker.shutdown')
      expect(owner.status).toBe(200)
      await vi.waitFor(() => expect(requestWorkerShutdown).toHaveBeenCalledTimes(1))
    } finally {
      server.dispose()
      await rm(userDataPath, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
