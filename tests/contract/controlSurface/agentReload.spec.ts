// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { fixture, now } from '../../unit/contexts/nodeControlTask.fixture'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerAgentReloadHandlers } from '../../../src/app/main/controlSurface/handlers/agentReloadHandlers'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import type { NodeLineageRecord } from '../../../src/contexts/workspace/domain/nodeLineage'
import type { SyncEventPayload } from '../../../src/shared/contracts/dto'

type Caller = 'user' | 'collaborator' | 'operator' | 'shell' | 'startedTerminal'

function setup(options: { delivered?: number; claimWindowMs?: number } = {}) {
  const f = fixture()
  const rows = new Map<string, NodeLineageRecord>([
    ['self', { nodeId: 'self', spawnedBy: null, rootNodeId: 'self', lineageDepth: 1 }],
    ['child', { nodeId: 'child', spawnedBy: 'self', rootNodeId: 'self', lineageDepth: 2 }],
  ])
  f.store.nodeLineage = {
    readMany: vi.fn(
      async (ids: readonly string[]) =>
        new Map(ids.flatMap(id => (rows.has(id) ? [[id, rows.get(id)!] as const] : []))),
    ),
  }
  f.advance(s => {
    for (const id of ['self', 'child', 'unrelated']) {
      s.workspaces[0].nodes.push({
        ...structuredClone(s.workspaces[0].nodes[0]),
        id,
        kind: 'agent',
        sessionId: `${id}-session`,
        agent: { taskId: null },
      })
      s.workspaces[0].spaces[0].nodeIds.push(id)
    }
  })
  const events: SyncEventPayload[] = []
  const publishSyncEvent = vi.fn((payload: SyncEventPayload) => {
    events.push(payload)
    return options.delivered ?? 2
  })
  const surface = createControlSurface()
  registerAgentReloadHandlers(surface, {
    getPersistenceStore: async () => f.store as unknown as PersistenceStore,
    publishSyncEvent,
    claimWindowMs: options.claimWindowMs ?? 2_000,
  })
  const base = createControlSurfaceHttpServerContext({
    enableWebShell: false,
    ptyProtocolVersion: 1,
    replayWindowMaxBytes: 10,
  })
  const grants = new SessionGrantRegistry(() => true)
  const grantFor = (nodeId: string) =>
    grants.issue(
      { projectId: 'project', spaceId: 'space', nodeId, sessionId: `${nodeId}-session` },
      now,
    ).grant
  const grant = grantFor('self')
  const auth = {
    collaborator: {
      grant,
      control: { level: 'collaborator', setting: 'collaborator', hostsAgent: true },
    },
    operator: { grant, control: { level: 'operator', setting: 'operator', hostsAgent: true } },
    // The person's own plain terminal (no creation record, no agent in it).
    shell: {
      grant: grantFor('shell'),
      control: { level: 'collaborator', setting: null, hostsAgent: false, personShell: true },
    },
    // A plain terminal another session started.
    startedTerminal: {
      grant: grantFor('started-terminal'),
      control: { level: 'collaborator', setting: null, hostsAgent: false, personShell: false },
    },
  } as const
  const invoke = (id: string, payload: unknown, caller: Caller = 'user') =>
    surface.invoke(
      {
        ...base,
        ...(caller === 'user'
          ? {}
          : { requestAuth: { kind: 'session-grant' as const, ...auth[caller] } }),
      },
      { kind: 'command', id, payload },
    )
  /** Waits until the broadcast went out, then returns its request id. */
  const requested = async () => {
    await vi.waitFor(() => expect(events).toHaveLength(1))
    const event = events[0]
    if (event.type !== 'agent.reload_requested') {
      throw new Error(`unexpected event ${event.type}`)
    }
    return event
  }
  return { invoke, events, publishSyncEvent, requested }
}

describe('agent.reload single execution', () => {
  it('grants a broadcast request to exactly one of several claiming windows', async () => {
    const t = setup({ delivered: 2 })
    const reload = t.invoke('agent.reload', { nodeId: 'child' })
    const event = await t.requested()
    expect(event).toMatchObject({ projectId: 'project', nodeId: 'child' })
    // Two windows claim the same broadcast concurrently, then a replayed event claims again.
    const claims = await Promise.all([
      t.invoke('agent.reload.claim', { requestId: event.requestId }),
      t.invoke('agent.reload.claim', { requestId: event.requestId }),
    ])
    const replay = await t.invoke('agent.reload.claim', { requestId: event.requestId })
    const granted = [...claims, replay].filter(
      claim => claim.ok && (claim.value as { granted: boolean }).granted,
    )
    expect(granted).toHaveLength(1)
    expect(granted[0]).toMatchObject({ ok: true, value: { granted: true, nodeId: 'child' } })
    const { claimId } = (granted[0] as { value: { claimId: string } }).value
    expect(
      await t.invoke('agent.reload.complete', { requestId: event.requestId, claimId, ok: true }),
    ).toMatchObject({ ok: true, value: { recorded: true } })
    expect(await reload).toMatchObject({
      ok: true,
      value: {
        nodeId: 'child',
        projectId: 'project',
        previousSessionId: 'child-session',
        requestId: event.requestId,
        accepted: true,
        completed: true,
        ok: true,
      },
    })
    expect((await reload) as { value: object }).not.toHaveProperty('value.message')
  })

  it('reports the window failure message when the granted reload fails', async () => {
    const t = setup({ delivered: 1 })
    const reload = t.invoke('agent.reload', { nodeId: 'child' })
    const event = await t.requested()
    const claim = await t.invoke('agent.reload.claim', { requestId: event.requestId })
    const { claimId } = (claim as { value: { claimId: string } }).value
    await t.invoke('agent.reload.complete', {
      requestId: event.requestId,
      claimId,
      ok: false,
      message: 'The resume session is missing.',
    })
    // A duplicate completion is ignored.
    expect(
      await t.invoke('agent.reload.complete', { requestId: event.requestId, claimId, ok: true }),
    ).toMatchObject({ ok: true, value: { recorded: false } })
    expect(await reload).toMatchObject({
      ok: true,
      value: {
        accepted: true,
        completed: true,
        ok: false,
        message: 'The resume session is missing.',
      },
    })
  })

  it('reports accepted without an outcome when the window stays silent', async () => {
    const t = setup({ delivered: 1 })
    const reload = t.invoke('agent.reload', { nodeId: 'child', timeoutMs: 1_000 })
    const event = await t.requested()
    vi.useFakeTimers()
    try {
      await t.invoke('agent.reload.claim', { requestId: event.requestId })
      await vi.advanceTimersByTimeAsync(1_000)
      expect(await reload).toMatchObject({
        ok: true,
        value: { accepted: true, completed: false, ok: false },
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('joins concurrent restarts of one agent: the window reloads it once', async () => {
    const t = setup({ delivered: 1 })
    const reloads = Array.from({ length: 5 }, () => t.invoke('agent.reload', { nodeId: 'child' }))
    const event = await t.requested()
    const claim = await t.invoke('agent.reload.claim', { requestId: event.requestId })
    const { claimId } = (claim as { value: { claimId: string } }).value
    await t.invoke('agent.reload.complete', { requestId: event.requestId, claimId, ok: true })
    for (const result of await Promise.all(reloads)) {
      expect(result).toMatchObject({
        ok: true,
        value: { requestId: event.requestId, accepted: true, completed: true, ok: true },
      })
    }
    expect(t.publishSyncEvent).toHaveBeenCalledTimes(1)
    // Once settled, a new restart is a new request.
    const again = t.invoke('agent.reload', { nodeId: 'child' })
    await vi.waitFor(() => expect(t.events).toHaveLength(2))
    await t.invoke('agent.reload.claim', {
      requestId: (t.events[1] as { requestId: string }).requestId,
      decline: true,
    })
    expect(await again).toMatchObject({ ok: true, value: { accepted: false } })
  })

  it('waits for the window at most 60 seconds', async () => {
    const t = setup({ delivered: 1 })
    expect(await t.invoke('agent.reload', { nodeId: 'child', timeoutMs: 60_001 })).toMatchObject({
      ok: false,
      error: { code: 'common.invalid_input' },
    })
    expect(t.publishSyncEvent).not.toHaveBeenCalled()
  })

  it('answers at once when every window declines (none shows the agent)', async () => {
    const t = setup({ delivered: 2, claimWindowMs: 60_000 })
    const reload = t.invoke('agent.reload', { nodeId: 'child' })
    const event = await t.requested()
    await t.invoke('agent.reload.claim', { requestId: event.requestId, decline: true })
    await t.invoke('agent.reload.claim', { requestId: event.requestId, decline: true })
    expect(await reload).toMatchObject({
      ok: true,
      value: { accepted: false, completed: false, ok: false },
    })
  })

  it('reports not accepted when no window is connected, and a late claim is refused', async () => {
    const t = setup({ delivered: 0 })
    expect(await t.invoke('agent.reload', { nodeId: 'child' })).toMatchObject({
      ok: true,
      value: { accepted: false },
    })
    const event = await t.requested()
    expect(await t.invoke('agent.reload.claim', { requestId: event.requestId })).toMatchObject({
      ok: true,
      value: { granted: false },
    })
  })

  it('expires an unclaimed request (no window shows the project), refusing a later claim', async () => {
    const t = setup({ delivered: 1, claimWindowMs: 20 })
    expect(await t.invoke('agent.reload', { nodeId: 'child' })).toMatchObject({
      ok: true,
      value: { accepted: false },
    })
    const event = await t.requested()
    expect(await t.invoke('agent.reload.claim', { requestId: event.requestId })).toMatchObject({
      ok: true,
      value: { granted: false },
    })
  })

  it('refuses unknown request ids and non-agent nodes', async () => {
    const t = setup()
    expect(await t.invoke('agent.reload.claim', { requestId: 'never-issued' })).toMatchObject({
      ok: true,
      value: { granted: false },
    })
    expect(await t.invoke('agent.reload', { nodeId: 'task' })).toMatchObject({
      ok: false,
      error: { code: 'node.unsupported_operation', details: { reason: 'not_agent' } },
    })
    expect(await t.invoke('agent.reload', { nodeId: 'missing' })).toMatchObject({
      ok: false,
      error: { code: 'node.not_found' },
    })
    expect(t.publishSyncEvent).not.toHaveBeenCalled()
  })
})

describe('agent.reload session grants', () => {
  it.each([
    ['collaborator', 'child', true],
    ['collaborator', 'unrelated', false],
    ['operator', 'unrelated', true],
    ['shell', 'unrelated', true],
    ['startedTerminal', 'unrelated', false],
  ] as const)('%s may reload %s: %s', async (caller, nodeId, allowed) => {
    const t = setup({ delivered: 0 })
    const result = await t.invoke('agent.reload', { nodeId }, caller)
    if (allowed) {
      expect(result).toMatchObject({ ok: true, value: { nodeId, accepted: false } })
      expect(t.publishSyncEvent).toHaveBeenCalledTimes(1)
    } else {
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'common.forbidden', details: { reason: 'not_created_by_caller' } },
      })
      expect(t.publishSyncEvent).not.toHaveBeenCalled()
    }
  })

  it('words the refusal for a caller that hosts no agent without the Operator level', async () => {
    const t = setup({ delivered: 0 })
    expect(
      await t.invoke('agent.reload', { nodeId: 'unrelated' }, 'startedTerminal'),
    ).toMatchObject({
      ok: false,
      error: {
        details: {
          message:
            "agent.reload would restart an agent this terminal did not start; a terminal that another session started restarts only what it started. A person can click Reload session in the agent's header. Nothing was changed.",
        },
      },
    })
    expect(await t.invoke('agent.reload', { nodeId: 'unrelated' }, 'collaborator')).toMatchObject({
      error: { details: { message: expect.stringContaining('Operator agent control level') } },
    })
  })

  it.each(['collaborator', 'operator'] as const)(
    '%s reloads its own agent only with includingSelf',
    async caller => {
      const t = setup({ delivered: 0 })
      expect(await t.invoke('agent.reload', { nodeId: 'self' }, caller)).toMatchObject({
        ok: false,
        error: { code: 'common.invalid_input', details: { reason: 'including_self_required' } },
      })
      expect(t.publishSyncEvent).not.toHaveBeenCalled()
      expect(
        await t.invoke('agent.reload', { nodeId: 'self', includingSelf: true }, caller),
      ).toMatchObject({ ok: true, value: { nodeId: 'self' } })
    },
  )
})
