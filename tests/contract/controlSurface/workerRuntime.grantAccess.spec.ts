// @vitest-environment node
import { createServer } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpRequestHandler } from '../../../src/app/main/controlSurface/controlSurfaceHttpRequestHandler'
import type { ControlSurfaceHttpRequestHandlerDeps } from '../../../src/app/main/controlSurface/controlSurfaceHttpRequestHandler'
import { registerAuthHandlers } from '../../../src/app/main/controlSurface/handlers/authHandlers'
import { registerWorkerShutdownHandlers } from '../../../src/app/main/controlSurface/handlers/workerShutdownHandlers'
import type { GrantControl } from '../../../src/app/main/controlSurface/http/sessionGrantControlLevel'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import { WebSessionManager } from '../../../src/app/main/controlSurface/http/webSessionManager'
import {
  registerWorkerConfigurationHandlers,
  withoutSavedRemoteToken,
} from '../../../src/app/worker/workerConfigurationHandlers'
import type { WorkerConfigurationOwner } from '../../../src/app/worker/workerConfigurationOwner'
import { createAppError } from '../../../src/shared/errors/appError'

const ctx = { now: () => new Date(), capabilities: {} } as never
const flushImmediates = async () => await new Promise<void>(done => setImmediate(done))

const operator: GrantControl = { level: 'operator', setting: 'operator', hostsAgent: true }
const operatorWithWorker: GrantControl = { ...operator, workerAccess: true }
const collaboratorWithWorker: GrantControl = {
  level: 'collaborator',
  setting: 'collaborator',
  hostsAgent: true,
  workerAccess: true,
}

/** The HTTP transport in front of `worker.shutdown` and the ticket operation, as one agent sees it. */
async function withTransport(
  options: {
    control: GrantControl
    role?: 'private' | 'web'
    passwordRequired?: boolean
  },
  run: (context: {
    call: (id: string, payload?: unknown, authorization?: string) => Promise<Response>
    requestShutdown: ReturnType<typeof vi.fn>
    origin: string
    webSessions: WebSessionManager
  }) => Promise<void>,
) {
  const requestShutdown = vi.fn()
  const surface = createControlSurface()
  const webSessions = new WebSessionManager()
  registerWorkerShutdownHandlers(surface, { requestShutdown })
  registerAuthHandlers(surface, { webSessions })
  const sessionGrants = new SessionGrantRegistry(() => true)
  const { token } = sessionGrants.issue({
    projectId: 'p',
    spaceId: 's',
    nodeId: 'n',
    sessionId: 'session',
  })
  const handler = createControlSurfaceHttpRequestHandler({
    controlSurface: surface,
    token: 'owner-token',
    sessionGrants,
    webSessions,
    ctx: { now: () => new Date(), capabilities: {} },
    isRuntimeClosed: () => false,
    getWebAccessPolicy: () => ({
      enabled: true,
      passwordRequired: options.passwordRequired === true,
    }),
    getPersistenceStore: vi.fn(async () => ({ readAppStateRevision: async () => 0 })),
    readGrantControl: async () => options.control,
  } as unknown as ControlSurfaceHttpRequestHandlerDeps)
  const server = createServer((req, res) => {
    void handler({
      req,
      res,
      listenerSyncClients: new Set(),
      listener: {
        role: options.role ?? 'private',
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
    await run({
      requestShutdown,
      origin: `http://127.0.0.1:${address.port}`,
      webSessions,
      call: async (id, payload = null, authorization = `Bearer ${token}`) =>
        await fetch(`http://127.0.0.1:${address.port}/invoke`, {
          method: 'POST',
          headers: { authorization, 'content-type': 'application/json' },
          body: JSON.stringify({
            kind: id === 'auth.issueWebSessionTicket' ? 'query' : 'command',
            id,
            payload,
          }),
        }),
    })
  } finally {
    await new Promise<void>(resolveClose => server.close(() => resolveClose()))
  }
}

describe('the Worker runtime for an agent, over HTTP', () => {
  it('serves worker.shutdown to an Operator agent while the Worker setting is on', async () => {
    await withTransport({ control: operatorWithWorker }, async ({ call, requestShutdown }) => {
      const response = await call('worker.shutdown')
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ ok: true, value: { ok: true } })
      await flushImmediates()
      expect(requestShutdown).toHaveBeenCalledTimes(1)
    })
  })

  it.each([
    ['the setting is off', operator, 'is turned off for agents', 'person'],
    [
      'the caller is below the Operator level',
      collaboratorWithWorker,
      'needs the Operator agent control level',
      'operator_level',
    ],
  ] as const)(
    'refuses worker.shutdown while %s, with the reason, and starts no shutdown',
    async (_name, control, words, requires) => {
      await withTransport({ control }, async ({ call, requestShutdown }) => {
        const response = await call('worker.shutdown')
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({
          ok: false,
          error: {
            code: 'common.forbidden',
            details: { requires, message: expect.stringContaining(words) },
          },
        })
        await flushImmediates()
        expect(requestShutdown).not.toHaveBeenCalled()
      })
    },
  )

  it('refuses even an admitted agent on a web-role listener', async () => {
    await withTransport(
      { control: operatorWithWorker, role: 'web' },
      async ({ call, requestShutdown }) => {
        expect((await call('worker.shutdown')).status).toBe(403)
        await flushImmediates()
        expect(requestShutdown).not.toHaveBeenCalled()
      },
    )
  })

  it('issues a web session ticket to an admitted agent, but never past a Browser Access password', async () => {
    await withTransport({ control: operatorWithWorker }, async ({ call }) => {
      const response = await call('auth.issueWebSessionTicket', {})
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        ok: true,
        value: { ticket: expect.any(String) },
      })
    })
    await withTransport(
      { control: operatorWithWorker, passwordRequired: true },
      async ({ call }) => {
        const response = await call('auth.issueWebSessionTicket', {})
        expect(response.status).toBe(403)
        const body = await response.json()
        expect(body).toMatchObject({
          ok: false,
          error: {
            code: 'common.forbidden',
            details: {
              reason: 'operation_denied',
              requires: 'person',
              message:
                'auth.issueWebSessionTicket is not available while Browser Access has a password: a ticket would open a Web session without it. A person signs in with the password. Nothing was changed.',
            },
          },
        })
        expect(JSON.stringify(body)).not.toMatch(/token|bearer|credential/i)
      },
    )
    await withTransport({ control: operator }, async ({ call }) => {
      expect((await call('auth.issueWebSessionTicket', {})).status).toBe(403)
    })
  })
})

describe('a Web session opened by an agent', () => {
  it('ends when agents may no longer open one; the session the app opened stays', async () => {
    await withTransport(
      { control: operatorWithWorker, role: 'web' },
      async ({ call, origin, webSessions }) => {
        const open = async (authorization?: string) => {
          const issued = await call('auth.issueWebSessionTicket', {}, authorization)
          const { value } = (await issued.json()) as { value: { ticket: string } }
          const claimed = await fetch(`${origin}/auth/claim?ticket=${value.ticket}`, {
            redirect: 'manual',
          })
          return claimed.headers.get('set-cookie')!.split(';')[0]
        }
        // Signed in or not is the transport's answer: 401 without a session, anything else with.
        const signedIn = async (cookie: string) =>
          (
            await fetch(`${origin}/invoke`, {
              method: 'POST',
              headers: { cookie, origin, 'content-type': 'application/json' },
              body: JSON.stringify({ kind: 'query', id: 'system.ping', payload: null }),
            })
          ).status !== 401
        const agent = await open()
        const app = await open('Bearer owner-token')
        expect([await signedIn(agent), await signedIn(app)]).toEqual([true, true])

        webSessions.setAgentSessionsAllowed(false)

        expect([await signedIn(agent), await signedIn(app)]).toEqual([false, true])
      },
    )
  })
})

describe('worker.shutdown handler for an agent', () => {
  it('runs for an Operator agent with the Worker setting on, and for no other grant', async () => {
    const requestShutdown = vi.fn()
    const surface = createControlSurface()
    registerWorkerShutdownHandlers(surface, { requestShutdown })
    const grant = { tier: 'interact' } as never
    for (const control of [operator, collaboratorWithWorker, undefined]) {
      const refused = await surface.invoke(
        { ...ctx, requestAuth: { kind: 'session-grant', grant, control } },
        { kind: 'command', id: 'worker.shutdown', payload: null },
      )
      expect(refused).toMatchObject({ ok: false, error: { code: 'common.forbidden' } })
    }
    await flushImmediates()
    expect(requestShutdown).not.toHaveBeenCalled()

    const result = await surface.invoke(
      { ...ctx, requestAuth: { kind: 'session-grant', grant, control: operatorWithWorker } },
      { kind: 'command', id: 'worker.shutdown', payload: null },
    )
    expect(result).toMatchObject({ ok: true, value: { ok: true } })
    await flushImmediates()
    expect(requestShutdown).toHaveBeenCalledTimes(1)
  })
})

describe('the Worker configuration for an agent', () => {
  const saved = 'saved-remote-value'
  const snapshot = {
    config: {
      version: 1,
      mode: 'remote',
      remote: { hostname: 'worker.example.test', port: 4310, token: saved },
      webUi: { enabled: false, port: null, exposeOnLan: false, passwordSet: false },
      updatedAt: '2026-12-12T00:00:00.000Z',
    },
    webAccess: { state: 'disabled', generation: 0, drainingGenerations: [] },
  }
  const owner = {
    getSnapshot: async () => snapshot,
    setConfig: async () => {
      throw createAppError('worker.unavailable', { details: { configurationSnapshot: snapshot } })
    },
    setWebUiSettings: async () => snapshot,
    setWebUiSecurity: async () => snapshot,
  } as unknown as WorkerConfigurationOwner
  const surface = createControlSurface()
  registerWorkerConfigurationHandlers(surface, owner)
  const agent = {
    kind: 'session-grant',
    grant: { tier: 'interact' } as never,
    control: operatorWithWorker,
  } as const
  const setConfig = {
    kind: 'command',
    id: 'worker.config.set',
    payload: { expectedUpdatedAt: null, value: { mode: 'local' } },
  } as const

  it('never shows an agent the saved remote token, in a result or in a refused write', async () => {
    const read = await surface.invoke(
      { ...ctx, requestAuth: agent },
      { kind: 'query', id: 'worker.config.get', payload: null },
    )
    expect(read).toMatchObject({
      ok: true,
      value: {
        config: { remote: { hostname: 'worker.example.test', port: 4310, token: { set: true } } },
      },
    })
    const refused = await surface.invoke({ ...ctx, requestAuth: agent }, setConfig)
    expect(refused).toMatchObject({
      ok: false,
      error: {
        code: 'worker.unavailable',
        details: { configurationSnapshot: { config: { remote: { token: { set: true } } } } },
      },
    })
    expect(JSON.stringify([read, refused])).not.toContain(saved)
  })

  it('returns the configuration as saved to the app', async () => {
    const read = await surface.invoke(
      { ...ctx, requestAuth: { kind: 'bearer' } },
      { kind: 'query', id: 'worker.config.get', payload: null },
    )
    expect(read).toMatchObject({ ok: true, value: { config: { remote: { token: saved } } } })
    const refused = await surface.invoke({ ...ctx, requestAuth: { kind: 'bearer' } }, setConfig)
    expect(JSON.stringify(refused)).toContain(saved)
  })

  it('leaves a configuration without a remote Worker as it is', () => {
    const local = { ...snapshot, config: { ...snapshot.config, mode: 'local', remote: null } }
    expect(withoutSavedRemoteToken(local)).toBe(local)
    expect(withoutSavedRemoteToken(null)).toBeNull()
  })
})
