// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { installAgentSpawnOwner } from '../../../src/app/main/controlSurface/agentSpawnContext'
import { registerSystemHandlers } from '../../../src/app/main/controlSurface/handlers/systemHandlers'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { SESSION_GRANT_POLICY } from '../../../src/app/main/controlSurface/http/sessionGrantPolicy'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import {
  OPERATION_REACH,
  operationReach,
} from '../../../src/shared/contracts/controlSurface/operationReach'

const base = createControlSurfaceHttpServerContext({
  enableWebShell: false,
  ptyProtocolVersion: 1,
  replayWindowMaxBytes: 10,
})
const identity = { projectId: 'home-project', spaceId: 'home-space', nodeId: 'home-node' }
const registry = new SessionGrantRegistry(() => true)
const local = registry.issue({ ...identity, sessionId: 'local' }).grant
const delegated = registry.issue({ ...identity, sessionId: 'remote', delegated: true }).grant
const as = (grant: typeof local) => ({
  ...base,
  requestAuth: { kind: 'session-grant' as const, grant },
})

const refusedByPolicy = (op: (typeof CONTROL_SURFACE_OPERATIONS)[number]) =>
  SESSION_GRANT_POLICY[op.id].access === 'deny' ||
  op.scope === 'admin' ||
  op.id.startsWith('worker.') ||
  op.id.startsWith('auth.')

function fixture(options: { realSystem?: boolean } = {}) {
  const surface = createControlSurface()
  const handlers = new Map<string, ReturnType<typeof vi.fn>>()
  for (const op of CONTROL_SURFACE_OPERATIONS) {
    if (options.realSystem && op.id.startsWith('system.')) {
      continue
    }
    const handle = vi.fn(() => ({ reached: op.id }))
    handlers.set(op.id, handle)
    surface.register(op.id, {
      kind: op.kind,
      validate: payload => payload,
      handle,
      defaultErrorCode: 'common.unexpected',
    })
  }
  if (options.realSystem) {
    registerSystemHandlers(surface, { appVersion: null })
  }
  return { surface, handlers }
}

describe('delegated session grants', () => {
  it('refuse every admitted canvas operation before its handler runs, and keep host operations', async () => {
    const { surface, handlers } = fixture()
    let refused = 0
    let kept = 0
    for (const op of CONTROL_SURFACE_OPERATIONS) {
      // Requests are sequential so each handler call count belongs to one operation.
      const result = await surface.invoke(as(delegated), {
        kind: op.kind,
        id: op.id,
        payload: {},
      })
      if (refusedByPolicy(op)) {
        // An operation that was already denied keeps its own reason, whatever its reach.
        expect(result, op.id).toMatchObject({
          ok: false,
          error: { code: 'common.forbidden', details: { reason: 'operation_denied' } },
        })
        expect(handlers.get(op.id)).not.toHaveBeenCalled()
      } else if (operationReach(op.id) === 'canvas') {
        refused += 1
        expect(result, op.id).toMatchObject({
          ok: false,
          error: {
            code: 'common.forbidden',
            details: { reason: 'canvas_unreachable', operationId: op.id },
          },
        })
        expect(handlers.get(op.id), op.id).not.toHaveBeenCalled()
      } else {
        kept += 1
        expect(result, op.id).toMatchObject({ ok: true })
        expect(handlers.get(op.id), op.id).toHaveBeenCalledTimes(1)
      }
    }
    expect(refused).toBeGreaterThan(40)
    expect(kept).toBeGreaterThan(20)
  })

  it('refuse with the fixed message and hint, and never answer not_found', async () => {
    const { surface } = fixture()
    const result = await surface.invoke(as(delegated), {
      kind: 'query',
      id: 'node.list',
      payload: {},
    })
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'common.forbidden',
        details: {
          reason: 'canvas_unreachable',
          operationId: 'node.list',
          message:
            'node.list is not available in this terminal: it runs on another Worker, and the canvas lives on your Home Worker, which this Worker cannot reach. Canvas and agent collaboration commands are available only to terminals and agents that run on Home.',
          hint: 'Check canvasReachable with "opencove whoami" before using canvas commands. Files and Git on this machine remain available; run "opencove api ops" to see what this terminal can use.',
        },
      },
    })
  })

  it('keep refusing an operation that is not in the catalog, through the existing deny path', async () => {
    const { surface } = fixture()
    expect(
      await surface.invoke(as(delegated), { kind: 'query', id: 'not.an.operation', payload: {} }),
    ).toMatchObject({
      ok: false,
      error: { code: 'common.forbidden', details: { reason: 'operation_denied' } },
    })
  })

  it('treat a catalog operation with no declared reach as canvas (the fail-closed default)', async () => {
    // filesystem.stat is host. Without a declared reach it must be refused, not kept.
    const reach = OPERATION_REACH as Record<string, 'canvas' | 'host'>
    const declared = reach['filesystem.stat']
    const { surface, handlers } = fixture()
    delete reach['filesystem.stat']
    try {
      const result = await surface.invoke(as(delegated), {
        kind: 'query',
        id: 'filesystem.stat',
        payload: {},
      })
      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'common.forbidden',
          details: { reason: 'canvas_unreachable', operationId: 'filesystem.stat' },
        },
      })
      expect(handlers.get('filesystem.stat')).not.toHaveBeenCalled()
    } finally {
      reach['filesystem.stat'] = declared
    }
  })

  it.each([
    ['query', 'session.get'],
    ['query', 'session.list'],
    ['query', 'session.snapshot'],
    ['query', 'session.presentationSnapshot'],
    ['query', 'session.finalMessage'],
    ['command', 'session.kill'],
    ['command', 'session.stopNode'],
    ['query', 'node.list'],
    ['query', 'node.get'],
    ['command', 'node.create'],
    ['command', 'node.update'],
    ['command', 'node.delete'],
    ['command', 'canvas.focus'],
    ['command', 'agent.prompt'],
    ['query', 'agent.list'],
    ['query', 'space.list'],
    ['command', 'note.create'],
  ] as const)('refuse %s %s, listed here independently of the reach table', async (kind, id) => {
    const { surface, handlers } = fixture()
    expect(await surface.invoke(as(delegated), { kind, id, payload: {} })).toMatchObject({
      ok: false,
      error: { code: 'common.forbidden', details: { reason: 'canvas_unreachable' } },
    })
    expect(handlers.get(id)).not.toHaveBeenCalled()
  })

  it('leave a grant that is not delegated exactly as it was', async () => {
    const { surface, handlers } = fixture()
    for (const op of CONTROL_SURFACE_OPERATIONS) {
      // Requests are sequential so each handler call count belongs to one operation.
      const result = await surface.invoke(as(local), { kind: op.kind, id: op.id, payload: {} })
      if (refusedByPolicy(op)) {
        expect(result, op.id).toMatchObject({
          ok: false,
          error: { details: { reason: 'operation_denied' } },
        })
        expect(handlers.get(op.id)).not.toHaveBeenCalled()
      } else if (SESSION_GRANT_POLICY[op.id].access === 'constrained') {
        // Constrained operations keep their own admission rules; reach never enters into them.
        expect(JSON.stringify(result), op.id).not.toContain('canvas_unreachable')
      } else {
        expect(result, op.id).toMatchObject({ ok: true })
        expect(handlers.get(op.id), op.id).toHaveBeenCalledTimes(1)
      }
    }
  })

  it('show canvas operations as denied in the catalog and in a single description', async () => {
    const { surface } = fixture({ realSystem: true })
    type Row = { id: string; access: string; reason?: string }
    const catalogRows = async (grant: typeof local) => {
      const catalog = await surface.invoke(as(grant), {
        kind: 'query',
        id: 'system.operations',
        payload: {},
      })
      if (!catalog.ok) {
        throw new Error('Catalog failed')
      }
      return (catalog.value as { operations: Row[] }).operations
    }
    const rows = await catalogRows(delegated)
    const row = (id: string) => rows.find(candidate => candidate.id === id)
    expect(row('node.list')).toMatchObject({
      access: 'denied',
      reason: expect.stringContaining('another Worker'),
    })
    expect(row('session.get')).toMatchObject({ access: 'denied' })
    expect(row('filesystem.stat')).toMatchObject({ access: 'allowed' })
    expect(row('system.whoami')).toMatchObject({ access: 'allowed' })
    const described = await surface.invoke(as(delegated), {
      kind: 'query',
      id: 'system.operation.describe',
      payload: { id: 'node.get' },
    })
    expect(described).toMatchObject({
      ok: true,
      value: { access: 'denied', reason: expect.stringContaining('another Worker') },
    })
    expect(
      (await catalogRows(local)).find(candidate => candidate.id === 'node.list'),
    ).toMatchObject({ access: 'allowed' })
  })

  it('report canvasReachable in whoami and skip the lineage census when delegated', async () => {
    const { surface } = fixture({ realSystem: true })
    const lineageQuota = vi.fn(async () => ({
      depth: 0,
      maxDepth: 3,
      liveInTree: 1,
      maxLiveInTree: 6,
    }))
    installAgentSpawnOwner(surface, { lineageQuota } as never, (async () => ({})) as never)
    const whoami = (grant: typeof local) =>
      surface.invoke(as(grant), { kind: 'query', id: 'system.whoami', payload: {} })
    expect(await whoami(local)).toMatchObject({
      ok: true,
      value: { canvasReachable: true, lineageQuota: { maxDepth: 3 } },
    })
    expect(lineageQuota).toHaveBeenCalledTimes(1)
    const remote = await whoami(delegated)
    expect(remote).toMatchObject({ ok: true, value: { canvasReachable: false, ...identity } })
    expect(remote).not.toHaveProperty('value.lineageQuota')
    expect(lineageQuota).toHaveBeenCalledTimes(1)
    const bearer = await surface.invoke(
      { ...base, requestAuth: { kind: 'bearer' } },
      { kind: 'query', id: 'system.whoami', payload: {} },
    )
    expect(bearer).not.toHaveProperty('value.canvasReachable')
  })
})
