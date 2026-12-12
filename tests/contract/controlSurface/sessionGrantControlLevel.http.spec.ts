// @vitest-environment node
import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { expect, it, vi } from 'vitest'
import { invoke } from '../../../src/app/cli/core/transport'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import {
  createControlSurfaceHttpRequestHandler,
  type ControlSurfaceHttpRequestHandlerDeps,
} from '../../../src/app/main/controlSurface/controlSurfaceHttpRequestHandler'
import { WebSessionManager } from '../../../src/app/main/controlSurface/http/webSessionManager'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import {
  grantControlMatters,
  type GrantControl,
} from '../../../src/app/main/controlSurface/http/sessionGrantControlLevel'
import { sessionGrantRule } from '../../../src/app/main/controlSurface/http/sessionGrantPolicy'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { registerSystemHandlers } from '../../../src/app/main/controlSurface/handlers/systemHandlers'

function fixture() {
  const surface = createControlSurface()
  registerSystemHandlers(surface, { appVersion: null })
  const store = vi.fn(() => ({ stored: true }))
  surface.register('plugin.storage.set', {
    kind: 'command',
    validate: x => x,
    handle: store,
    defaultErrorCode: 'common.unexpected',
  })
  surface.register('agent.reload', {
    kind: 'command',
    validate: x => x,
    handle: ctx => ({
      level: ctx.requestAuth?.kind === 'session-grant' ? ctx.requestAuth.control?.level : null,
    }),
    defaultErrorCode: 'common.unexpected',
  })
  surface.register('node.list', {
    kind: 'query',
    validate: x => x,
    handle: () => ({ nodes: [] }),
    defaultErrorCode: 'common.unexpected',
  })
  const grants = new SessionGrantRegistry(() => true)
  const { token } = grants.issue({
    projectId: 'project-1',
    spaceId: 'space-1',
    nodeId: 'node-123',
    sessionId: 'session-1',
  })
  let control: GrantControl = { level: 'operator', setting: 'operator' }
  const readGrantControl = vi.fn(async () => control)
  const grantActivity = { record: vi.fn(async () => {}) }
  const handler = createControlSurfaceHttpRequestHandler({
    controlSurface: surface,
    token: 'worker-token',
    sessionGrants: grants,
    readGrantControl,
    grantActivity,
    webSessions: new WebSessionManager(),
    ctx: { now: () => new Date(), capabilities: {} },
    isRuntimeClosed: () => false,
    getWebAccessPolicy: () => ({ enabled: false, passwordRequired: false }),
    getPersistenceStore: vi.fn(),
  } as unknown as ControlSurfaceHttpRequestHandlerDeps)
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    const req = Object.assign(new EventEmitter(), {
      method: 'POST',
      url: '/invoke',
      headers: Object.fromEntries(new Headers(init?.headers)),
    }) as IncomingMessage
    let body = ''
    const res = Object.assign(new EventEmitter(), {
      statusCode: 0,
      setHeader: vi.fn(),
      end: (value: string) => {
        body = value
      },
    }) as unknown as ServerResponse
    const pending = handler({
      req,
      res,
      listenerSyncClients: new Set(),
      listener: {
        role: 'private',
        hostname: 'localhost',
        bindHostname: 'localhost',
        port: 0,
        enableWebShell: false,
        webUiPasswordHash: null,
        webUiAuthRevision: 0,
        isWebUiAuthRevisionCurrent: () => true,
      },
    })
    await vi.waitFor(() => expect(req.listenerCount('end')).toBe(1), { interval: 1 })
    req.emit('data', String(init?.body))
    req.emit('end')
    await pending
    return new Response(body, { status: res.statusCode })
  }
  const call = (id: string, kind: 'query' | 'command', payload: unknown = {}) =>
    invoke({ endpoint: 'http://fixture', token }, { kind, id, payload }, { timeoutMs: 1000, fetch })
  return {
    surface,
    call,
    store,
    readGrantControl,
    grantActivity,
    setControl: (next: GrantControl) => {
      control = next
    },
  }
}

it('reports the effective level in whoami and annotates operations with class', async () => {
  const f = fixture()
  expect(await f.call('system.whoami', 'query')).toMatchObject({
    kind: 'session-grant',
    controlLevel: 'operator',
    controlLevelSetting: 'operator',
  })
  const ops = (await f.call('system.operations', 'query')) as {
    operations: Array<{ id: string; class: string; access: string }>
  }
  expect(ops.operations.find(op => op.id === 'plugin.storage.set')).toMatchObject({
    class: 'configure',
    access: 'allowed',
  })
  f.setControl({ level: 'collaborator', setting: 'operator' })
  expect(await f.call('system.whoami', 'query')).toMatchObject({
    controlLevel: 'collaborator',
    controlLevelSetting: 'operator',
  })
})

it('reads the level on each configure request and refuses it after a person turns it down', async () => {
  const f = fixture()
  expect(await f.call('plugin.storage.set', 'command')).toEqual({ stored: true })
  f.setControl({ level: 'collaborator', setting: 'collaborator' })
  await expect(f.call('plugin.storage.set', 'command')).rejects.toMatchObject({
    code: 'common.forbidden',
    exitCode: 4,
    details: {
      reason: 'operation_denied',
      requires: 'operator_level',
      operationClass: 'configure',
    },
  })
  expect(f.store).toHaveBeenCalledOnce()
  expect(f.readGrantControl).toHaveBeenCalledTimes(2)
})

it('hands the level to agent.reload, whose reach is wider at the Operator level', async () => {
  const f = fixture()
  expect(await f.call('agent.reload', 'command', { nodeId: 'other-agent' })).toEqual({
    level: 'operator',
  })
  f.setControl({ level: 'collaborator', setting: 'collaborator' })
  expect(await f.call('agent.reload', 'command', { nodeId: 'other-agent' })).toEqual({
    level: 'collaborator',
  })
})

it('hides a provider resume id in the response to a grant, not inside the Worker', async () => {
  const f = fixture()
  f.surface.register('session.get', {
    kind: 'query',
    validate: x => x,
    handle: () => ({ sessionId: 'agent-session', resumeSessionId: 'resume-123' }),
    defaultErrorCode: 'common.unexpected',
  })
  // A handler that composes another operation with the caller's context, as node.create does
  // when it launches an agent: it must see the id it is about to save.
  f.surface.register('node.get', {
    kind: 'query',
    validate: x => x,
    handle: async ctx => {
      const inner = await f.surface.invoke(ctx, { kind: 'query', id: 'session.get', payload: {} })
      return {
        saved: inner.ok ? (inner.value as { resumeSessionId?: string }).resumeSessionId : null,
      }
    },
    defaultErrorCode: 'common.unexpected',
  })
  expect(await f.call('session.get', 'query', { sessionId: 'agent-session' })).toEqual({
    sessionId: 'agent-session',
    resumable: true,
  })
  expect(await f.call('node.get', 'query', { nodeId: 'node-123' })).toEqual({ saved: 'resume-123' })
})

it('resolves the level for every constrained operation whose rule names a level', () => {
  const named = CONTROL_SURFACE_OPERATIONS.map(operation => operation.id).filter(id => {
    const rule = sessionGrantRule(id, 'operator')
    return rule.access === 'constrained' && /operator level/i.test(rule.reason)
  })
  // The handler of such an operation reads the level, so admission must have resolved it.
  expect(named).toContain('agent.reload')
  expect(named.filter(id => !grantControlMatters(id))).toEqual([])
})

it('does not read the level for an operation it cannot change', async () => {
  const f = fixture()
  await f.call('node.list', 'query')
  expect(f.readGrantControl).not.toHaveBeenCalled()
})

it('records refusals and admitted mutations of grant callers, but not reads', async () => {
  const f = fixture()
  await f.call('node.list', 'query')
  await f.call('plugin.storage.set', 'command', { pluginId: 'plugin-a', value: 'private' })
  f.setControl({ level: 'collaborator', setting: 'collaborator' })
  await expect(f.call('plugin.storage.set', 'command', { pluginId: 'plugin-a' })).rejects.toThrow()
  expect(f.grantActivity.record.mock.calls.map(([entry]) => entry)).toEqual([
    expect.objectContaining({
      operationId: 'plugin.storage.set',
      class: 'configure',
      decision: 'allowed',
      outcome: 'ok',
      level: 'operator',
      nodeId: 'node-123',
      sessionId: 'session-1',
      target: { pluginId: 'plugin-a' },
    }),
    expect.objectContaining({
      operationId: 'plugin.storage.set',
      decision: 'denied',
      reason: 'operation_denied',
      level: 'collaborator',
    }),
  ])
  expect(JSON.stringify(f.grantActivity.record.mock.calls)).not.toContain('private')
})
