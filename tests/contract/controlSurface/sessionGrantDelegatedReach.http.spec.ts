// @vitest-environment node
import { EventEmitter } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { expect, it, vi } from 'vitest'
import {
  createControlSurfaceHttpRequestHandler,
  type ControlSurfaceHttpRequestHandlerDeps,
} from '../../../src/app/main/controlSurface/controlSurfaceHttpRequestHandler'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import { WebSessionManager } from '../../../src/app/main/controlSurface/http/webSessionManager'
import { AgentRunStateRegistry } from '../../../src/contexts/agent/application/AgentRunStateRegistry'
import { canonicalSelection } from '../../../src/shared/contracts/dto/eventStream'

const listener = {
  role: 'private',
  hostname: '127.0.0.1',
  bindHostname: '127.0.0.1',
  port: 0,
  enableWebShell: false,
  webUiPasswordHash: null,
  webUiAuthRevision: 0,
  isWebUiAuthRevisionCurrent: () => true,
} as const
const identity = { projectId: 'home-project', spaceId: 'home-space', nodeId: 'home-node' }

it('refuses a delegated grant at HTTP admission, before the control surface is invoked', async () => {
  const controlSurface = createControlSurface()
  const reached = vi.fn(() => ({ ok: true }))
  for (const [id, kind] of [
    ['node.list', 'query'],
    ['session.get', 'query'],
    ['filesystem.stat', 'query'],
  ] as const) {
    controlSurface.register(id, {
      kind,
      validate: payload => payload,
      handle: reached,
      defaultErrorCode: 'common.unexpected',
    })
  }
  const sessionGrants = new SessionGrantRegistry(() => true)
  const remote = sessionGrants.issue({ ...identity, sessionId: 'remote', delegated: true })
  const home = sessionGrants.issue({ ...identity, sessionId: 'home' })
  const invoke = vi.spyOn(controlSurface, 'invoke')
  const handler = createControlSurfaceHttpRequestHandler({
    controlSurface,
    token: 'test-token',
    sessionGrants,
    webSessions: new WebSessionManager(),
    ctx: { now: () => new Date(), capabilities: {} },
    isRuntimeClosed: () => false,
    getWebAccessPolicy: () => ({ enabled: false, passwordRequired: false }),
    getPersistenceStore: vi.fn(async () => ({ readAppStateRevision: async () => 0 })),
  } as unknown as ControlSurfaceHttpRequestHandlerDeps)
  const server = createServer((req, res) => {
    void handler({ req, res, listenerSyncClients: new Set(), listener })
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Missing address')
    }
    const invokeHttp = (token: string, id: string) =>
      fetch(`http://127.0.0.1:${address.port}/invoke`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'query', id, payload: {} }),
      })
    for (const id of ['node.list', 'session.get']) {
      // Requests are sequential so the invoke spy count belongs to one request.
      const response = await invokeHttp(remote.token, id)
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({
        ok: false,
        error: {
          code: 'common.forbidden',
          details: { reason: 'canvas_unreachable', operationId: id },
        },
      })
    }
    expect(invoke).not.toHaveBeenCalled()
    expect(reached).not.toHaveBeenCalled()
    const kept = await invokeHttp(remote.token, 'filesystem.stat')
    expect(kept.status).toBe(200)
    expect(invoke).toHaveBeenCalledTimes(1)
    const sameOnHome = await invokeHttp(home.token, 'node.list')
    expect(sameOnHome.status).toBe(200)
    expect(invoke).toHaveBeenCalledTimes(2)
  } finally {
    server.closeAllConnections()
    if (server.listening) {
      await new Promise<void>((resolve, reject) =>
        server.close(error => (error ? reject(error) : resolve())),
      )
    }
  }
})

function eventsFixture(delegated: boolean, search: string) {
  const grants = new SessionGrantRegistry(() => true)
  const issued = grants.issue({
    ...identity,
    sessionId: 'session',
    ...(delegated ? { delegated } : {}),
  })
  const registry = new AgentRunStateRegistry({
    epoch: 'e',
    now: () => 1,
    createTurnId: () => 't',
    schedule: () => () => {},
  })
  const url = new URL(`http://fake/events${search}`)
  url.searchParams.set('selection', JSON.stringify(canonicalSelection({})))
  const req = Object.assign(new EventEmitter(), {
    url: url.pathname + url.search,
    method: 'GET',
    headers: { authorization: `Bearer ${issued.token}` },
    socket: {},
  }) as unknown as IncomingMessage
  const res = Object.assign(new EventEmitter(), {
    statusCode: 0,
    destroyed: false,
    writableEnded: false,
    writableFinished: false,
    setHeader: vi.fn(),
    writeHead: vi.fn(),
    write: vi.fn(() => true),
    end: vi.fn(() => {
      res.writableEnded = true
      res.emit('finish')
    }),
    destroy: vi.fn(() => {
      res.destroyed = true
      res.emit('close')
      return res
    }),
  })
  const deps = {
    token: 'worker',
    sessionGrants: grants,
    webSessions: new WebSessionManager(),
    controlSurface: createControlSurface(),
    ctx: { now: () => new Date(), capabilities: {} },
    agentRuns: registry,
    agentClients: new Set(),
    syncClients: new Set(),
    syncEventBuffer: [],
    isRuntimeClosed: () => false,
    getWebAccessPolicy: () => ({ enabled: false, passwordRequired: false }),
    getPersistenceStore: async () => ({ nodeLineage: { readMany: async () => new Map() } }),
  } as unknown as ControlSurfaceHttpRequestHandlerDeps
  const run = () =>
    createControlSurfaceHttpRequestHandler(deps)({
      req,
      res: res as unknown as ServerResponse,
      listenerSyncClients: new Set(),
      listener,
    })
  return { req, res, deps, run }
}

it.each([
  ['the CLI agent stream', '?stream=agent&format=cli-v1'],
  ['the agent stream', '?stream=agent'],
  ['the canvas sync stream', ''],
])('refuses a delegated grant on /events (%s) before subscribing', async (_name, search) => {
  const f = eventsFixture(true, search)
  await f.run()
  expect(f.res.statusCode).toBe(403)
  expect(JSON.parse(String(f.res.end.mock.calls[0]?.[0]))).toMatchObject({
    ok: false,
    error: {
      code: 'common.forbidden',
      details: { reason: 'canvas_unreachable', operationId: 'events' },
    },
  })
  expect(f.res.write).not.toHaveBeenCalled()
  expect(f.deps.agentClients!.size).toBe(0)
  expect(f.deps.syncClients.size).toBe(0)
})

it('still serves the CLI agent stream to a grant that is not delegated', async () => {
  const f = eventsFixture(false, '?stream=agent&format=cli-v1')
  await f.run()
  expect(f.res.statusCode).not.toBe(403)
  expect(f.res.write).toHaveBeenCalled()
  f.req.emit('close')
})
