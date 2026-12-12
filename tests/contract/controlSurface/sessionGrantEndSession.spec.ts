// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { fixture, now } from '../../unit/contexts/nodeControlTask.fixture'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { installGrantTargetGuard } from '../../../src/app/main/controlSurface/grantTargetGuard'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import { registerSessionInputHandlers } from '../../../src/app/main/controlSurface/handlers/sessionInputHandlers'
import { registerSpaceLifecycleHandlers } from '../../../src/app/main/controlSurface/handlers/spaceLifecycleHandlers'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import type { ApprovedWorkspaceStore } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStore'
import type { NodeLineageRecord } from '../../../src/contexts/workspace/domain/nodeLineage'
import type { NodeControlTerminalRunObserver } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { fakeGit } from './spaceLifecycle.testUtils'
import { registerOperation } from '../../../src/app/main/controlSurface/registerOperation'
import { sessionKillOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/session'
import { agentPromptOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/agent'
import { getControlSurfaceOperation } from '../../../src/shared/contracts/controlSurface/operations'

type Caller = 'person' | 'collaborator' | 'operator' | 'shell' | 'startedTerminal' | 'standalone'

/**
 * One project: the caller's agent `self`, a terminal it started (`mine`), a running terminal the
 * person started (`theirs`), an exited one (`theirs-exited`), the person's own shell (`shell`, a
 * plain terminal with no creation record) and a note.
 */
function setup(
  extra: {
    /** `stale`: a person's terminal whose saved exit is stale; the runtime still runs it. */
    stale?: boolean
    /** `elsewhere`: a person's agent whose session this runtime does not hold (managed, remote). */
    elsewhere?: boolean
    /** `stopped`: a person's terminal stopped before a Worker restart; the runtime forgot it. */
    stopped?: boolean
  } = {},
) {
  const f = fixture()
  // Roots (`self`, `theirs`, `shell`) have no creation record.
  const rows = new Map<string, NodeLineageRecord>([
    ['mine', { nodeId: 'mine', spawnedBy: 'self', rootNodeId: 'self', lineageDepth: 2 }],
  ])
  f.store.nodeLineage = {
    readMany: vi.fn(
      async (ids: readonly string[]) =>
        new Map(ids.flatMap(id => (rows.has(id) ? [[id, rows.get(id)!] as const] : []))),
    ),
  }
  // `loose-session` runs with no window: a session the Worker knows that no saved node owns.
  const running = new Set([
    'self-session',
    'mine-session',
    'theirs-session',
    'shell-session',
    'loose-session',
  ])
  f.advance(s => {
    const template = s.workspaces[0].nodes[0]
    const add = (id: string, kind: string, fields: Record<string, unknown> = {}) => {
      s.workspaces[0].nodes.push({
        ...structuredClone(template),
        id,
        kind,
        title: id,
        task: null,
        agent: kind === 'agent' ? { taskId: null } : null,
        sessionId: kind === 'note' ? null : `${id}-session`,
        ...fields,
      })
      s.workspaces[0].spaces[0].nodeIds.push(id)
    }
    add('self', 'agent')
    add('mine', 'terminal')
    add('theirs', 'terminal')
    add('theirs-exited', 'terminal', { endedAt: now.toISOString(), exitCode: 0 })
    add('note', 'note')
    add('shell', 'terminal')
    if (extra.stale) {
      add('stale', 'terminal', { endedAt: now.toISOString(), exitCode: 0 })
    }
    if (extra.elsewhere) {
      add('elsewhere', 'agent', { status: 'running' })
    }
    if (extra.stopped) {
      // A recorded stop: ended, no exit code of its own (terminalRun.ts).
      add('stopped', 'terminal', { endedAt: now.toISOString(), exitCode: null })
    }
  })
  if (extra.stale) {
    running.add('stale-session')
  }
  const observe: NodeControlTerminalRunObserver = (_nodeId, sessionId) => ({
    session: running.has(sessionId)
      ? { status: 'running', exitCode: null }
      : sessionId === 'elsewhere-session' || sessionId === 'stopped-session'
        ? { status: 'absent', exitCode: null }
        : { status: 'exited', exitCode: 0 },
    command: null,
  })
  const killExactSession = vi.fn((sessionId: string) => {
    running.delete(sessionId)
  })
  const persistence = f.store as unknown as PersistenceStore
  const surface = createControlSurface()
  installGrantTargetGuard(surface, async () => ({ ...f.store, observeTerminalRun: observe }))
  registerNodeControlHandlers(surface, {
    topology: {} as Parameters<typeof registerNodeControlHandlers>[1]['topology'],
    getPersistenceStore: async () => persistence,
    killExactSession,
    terminalRuns: { observe, noteCommand: () => {} },
  })
  registerSessionInputHandlers(surface, {
    getPersistenceStore: async () => persistence,
    ptyStreamHub: {} as Parameters<typeof registerSessionInputHandlers>[1]['ptyStreamHub'],
    ptyRuntime: { kill: killExactSession },
  })
  // session.kill's own handler needs a PTY runtime; the rule runs before any handler.
  registerOperation(surface, sessionKillOperation, {
    handle: async (_ctx, input) => {
      killExactSession(input.sessionId)
    },
    defaultErrorCode: 'common.unexpected',
  })
  const prompted = vi.fn()
  registerOperation(surface, agentPromptOperation, {
    handle: async (_ctx, input) => {
      prompted(input.sessionId ?? input.nodeId)
      return { reached: true } as never
    },
    defaultErrorCode: 'common.unexpected',
  })
  registerSpaceLifecycleHandlers(surface, {
    getPersistenceStore: async () => persistence,
    approvedWorkspaces: {} as ApprovedWorkspaceStore,
    killExactSession,
    gitPort: fakeGit(),
    terminalRuns: { observe },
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
  // What readGrantControl computes for each caller (sessionGrantControlLevel.spec pins that).
  const auth = {
    collaborator: {
      grant: grantFor('self'),
      control: { level: 'collaborator', setting: 'collaborator', hostsAgent: true },
    },
    operator: {
      grant: grantFor('self'),
      control: { level: 'operator', setting: 'operator', hostsAgent: true },
    },
    shell: {
      grant: grantFor('shell'),
      control: {
        level: 'collaborator',
        setting: 'operator',
        hostsAgent: false,
        personShell: true,
      },
    },
    standalone: {
      grant: grants.issue(
        { projectId: 'project', spaceId: null, nodeId: null, sessionId: 'loose-session' },
        now,
      ).grant,
      control: { level: 'collaborator', setting: 'collaborator', hostsAgent: false },
    },
    startedTerminal: {
      grant: grantFor('mine'),
      control: {
        level: 'collaborator',
        setting: 'operator',
        hostsAgent: false,
        personShell: false,
      },
    },
  } as const
  const invoke = (id: string, payload: unknown, caller: Caller) =>
    surface.invoke(
      {
        ...base,
        ...(caller === 'person'
          ? {}
          : { requestAuth: { kind: 'session-grant' as const, ...auth[caller] } }),
      },
      { kind: 'command', id, payload },
    )
  const nodeIds = () => f.state().workspaces[0].nodes.map(node => node.id)
  return { ...f, invoke, killExactSession, running, nodeIds, prompted }
}

/** A terminal another session started hosts no agent: it is never offered the Operator level. */
function expectTerminalRefusal(result: unknown, operationId: string) {
  expect(result).toMatchObject({
    ok: false,
    error: {
      code: 'common.forbidden',
      details: { reason: 'not_created_by_caller', operationId },
    },
  })
  const message = String(
    (result as { error: { details: { message: string } } }).error.details.message,
  )
  expect(message).toBe(
    `${operationId} would end a session this terminal did not start; a terminal that another session started ends only what it started. A person can stop it in OpenCove. Nothing was changed.`,
  )
  expect(message).not.toContain('Operator')
}

function expectEndSessionRefusal(result: unknown, operationId: string) {
  expect(result).toMatchObject({
    ok: false,
    error: {
      code: 'common.forbidden',
      details: { reason: 'not_created_by_caller', operationId },
    },
  })
  const message = String(
    (result as { error: { details: { message: string } } }).error.details.message,
  )
  expect(message).toMatch(new RegExp(`^${operationId.replace('.', '\\.')} would end a session`))
  expect(message).toContain('Operator agent control level')
  expect(message).toContain('Settings → Agent → Permissions → Agent control')
  expect(message).toMatch(/\. Nothing was changed\.$/)
}

describe('session.stopNode', () => {
  it('stops a terminal the caller started at Collaborator', async () => {
    const t = setup()
    expect(
      await t.invoke(
        'session.stopNode',
        { nodeId: 'mine', sessionId: 'mine-session' },
        'collaborator',
      ),
    ).toMatchObject({ ok: true, value: { stopped: true } })
    expect(t.killExactSession).toHaveBeenCalledWith('mine-session')
  })

  it("refuses the person's running terminal at Collaborator and stops nothing", async () => {
    const t = setup()
    const result = await t.invoke(
      'session.stopNode',
      { nodeId: 'theirs', sessionId: 'theirs-session' },
      'collaborator',
    )
    expectEndSessionRefusal(result, 'session.stopNode')
    expect(t.killExactSession).not.toHaveBeenCalled()
    expect(t.running.has('theirs-session')).toBe(true)
  })

  it.each(['operator', 'person'] as const)('stops any terminal for %s', async caller => {
    const t = setup()
    expect(
      await t.invoke('session.stopNode', { nodeId: 'theirs', sessionId: 'theirs-session' }, caller),
    ).toMatchObject({ ok: true })
    expect(t.killExactSession).toHaveBeenCalledWith('theirs-session')
  })

  it("lets the person's own shell stop a session it did not start, as before the rule", async () => {
    const t = setup()
    expect(
      await t.invoke(
        'session.stopNode',
        { nodeId: 'theirs', sessionId: 'theirs-session' },
        'shell',
      ),
    ).toMatchObject({ ok: true })
    expect(t.killExactSession).toHaveBeenCalledWith('theirs-session')
  })

  it('refuses a terminal another session started, without offering the Operator level', async () => {
    const t = setup()
    expectTerminalRefusal(
      await t.invoke(
        'session.stopNode',
        { nodeId: 'theirs', sessionId: 'theirs-session' },
        'startedTerminal',
      ),
      'session.stopNode',
    )
    expectTerminalRefusal(
      await t.invoke('session.kill', { sessionId: 'theirs-session' }, 'startedTerminal'),
      'session.kill',
    )
    expect(t.running.has('theirs-session')).toBe(true)
  })

  it('applies the same rule to session.kill by session id', async () => {
    const t = setup()
    expectEndSessionRefusal(
      await t.invoke('session.kill', { sessionId: 'theirs-session' }, 'collaborator'),
      'session.kill',
    )
  })
})

describe('a session id that no window owns', () => {
  const loose = { sessionId: 'loose-session' }

  it('is refused to a Collaborator agent with the end-session refusal; nothing is stopped', async () => {
    const t = setup()
    expectEndSessionRefusal(await t.invoke('session.kill', loose, 'collaborator'), 'session.kill')
    expect(t.killExactSession).not.toHaveBeenCalled()
    expect(t.running.has('loose-session')).toBe(true)
  })

  it('is refused to a terminal another session started', async () => {
    const t = setup()
    expectTerminalRefusal(await t.invoke('session.kill', loose, 'startedTerminal'), 'session.kill')
  })

  it("is refused to the person's shell: its project is not known", async () => {
    const t = setup()
    expect(await t.invoke('session.kill', loose, 'shell')).toMatchObject({
      ok: false,
      error: { code: 'common.forbidden', details: { reason: 'project_mismatch' } },
    })
    expect(t.killExactSession).not.toHaveBeenCalled()
  })

  it.each(['operator', 'person'] as const)('reaches the handler for %s', async caller => {
    const t = setup()
    expect(await t.invoke('session.kill', loose, caller)).toMatchObject({ ok: true })
    expect(t.killExactSession).toHaveBeenCalledWith('loose-session')
  })

  it('stays the caller’s own when it is the grant’s own session (a session with no window)', async () => {
    const t = setup()
    expect(
      await t.invoke('session.kill', { ...loose, includingSelf: true }, 'standalone'),
    ).toMatchObject({ ok: true })
    expect(t.killExactSession).toHaveBeenCalledWith('loose-session')
  })

  it('is refused to agent.prompt by session id below the Operator level', async () => {
    const t = setup()
    expect(
      await t.invoke('agent.prompt', { ...loose, text: 'Review the notes' }, 'collaborator'),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'common.forbidden',
        details: { reason: 'project_mismatch', operationId: 'agent.prompt' },
      },
    })
    expect(t.prompted).not.toHaveBeenCalled()
    expect(
      await t.invoke('agent.prompt', { ...loose, text: 'Review the notes' }, 'operator'),
    ).toMatchObject({ ok: true })
    // A window's session in the caller's project is prompted as before.
    expect(
      await t.invoke(
        'agent.prompt',
        { sessionId: 'theirs-session', text: 'Review the notes' },
        'collaborator',
      ),
    ).toMatchObject({ ok: true })
  })

  it('a node id that no saved agent or terminal window owns is refused like an unowned session id', async () => {
    const t = setup()
    // A window between spawn and save, or any id the run registry may still bind.
    expectEndSessionRefusal(
      await t.invoke('session.kill', { nodeId: 'unsaved-agent' }, 'collaborator'),
      'session.kill',
    )
    expect(
      await t.invoke('agent.prompt', { nodeId: 'unsaved-agent', text: 'Review' }, 'collaborator'),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'common.forbidden',
        details: { reason: 'project_mismatch', operationId: 'agent.prompt' },
      },
    })
    // A note is no window that owns a session either.
    expect(
      await t.invoke('agent.prompt', { nodeId: 'note', text: 'Review' }, 'collaborator'),
    ).toMatchObject({ ok: false, error: { code: 'common.forbidden' } })
    expect(t.prompted).not.toHaveBeenCalled()
    expect(t.killExactSession).not.toHaveBeenCalled()
    // A saved window in the caller's project is reached as before; Operator reaches any id.
    expect(
      await t.invoke('agent.prompt', { nodeId: 'theirs', text: 'Review' }, 'collaborator'),
    ).toMatchObject({ ok: true })
    expect(
      await t.invoke('agent.prompt', { nodeId: 'unsaved-agent', text: 'Review' }, 'operator'),
    ).toMatchObject({ ok: true })
  })

  it('an id the Worker does not know is refused the same way, so ids are not probed', async () => {
    const t = setup()
    expectEndSessionRefusal(
      await t.invoke('session.kill', { sessionId: 'nowhere-session' }, 'collaborator'),
      'session.kill',
    )
  })
})

describe('a session counts as live unless the runtime shows it ended', () => {
  it('a stale recorded exit does not skip the rule while the runtime runs the session', async () => {
    const t = setup({ stale: true })
    expectEndSessionRefusal(
      await t.invoke('session.kill', { nodeId: 'stale' }, 'collaborator'),
      'session.kill',
    )
    expectEndSessionRefusal(
      await t.invoke(
        'session.stopNode',
        { nodeId: 'stale', sessionId: 'stale-session' },
        'collaborator',
      ),
      'session.stopNode',
    )
    expectEndSessionRefusal(
      await t.invoke('node.delete', { nodeId: 'stale' }, 'collaborator'),
      'node.delete',
    )
    expect(t.killExactSession).not.toHaveBeenCalled()
  })

  it('a session the runtime does not hold (managed or remote) counts as live everywhere', async () => {
    const t = setup({ elsewhere: true })
    expectEndSessionRefusal(
      await t.invoke('session.kill', { nodeId: 'elsewhere' }, 'collaborator'),
      'session.kill',
    )
    expectEndSessionRefusal(
      await t.invoke('node.delete', { nodeId: 'elsewhere' }, 'collaborator'),
      'node.delete',
    )
    const archive = await t.invoke(
      'space.archive',
      { spaceId: 'space', includingSelf: true },
      'collaborator',
    )
    expectEndSessionRefusal(archive, 'space.archive')
    expect(archive).toMatchObject({
      error: { details: { nodeIds: expect.arrayContaining(['elsewhere']) } },
    })
    expect(t.nodeIds()).toContain('elsewhere')
    // The person and Operator still close it.
    expect(await t.invoke('node.delete', { nodeId: 'elsewhere' }, 'operator')).toMatchObject({
      ok: true,
    })
  })
})

describe('a recorded stop after the runtime forgot the session', () => {
  it('lets a Collaborator close a stopped terminal it did not start', async () => {
    const t = setup({ stopped: true })
    expect(await t.invoke('node.delete', { nodeId: 'stopped' }, 'collaborator')).toMatchObject({
      ok: true,
      value: { session: 'none' },
    })
    expect(t.nodeIds()).not.toContain('stopped')
  })

  it('does not list it among the live sessions an archive would end', async () => {
    const t = setup({ stopped: true })
    const archive = await t.invoke(
      'space.archive',
      { spaceId: 'space', includingSelf: true },
      'collaborator',
    )
    expectEndSessionRefusal(archive, 'space.archive')
    expect(archive).toMatchObject({ error: { details: { nodeIds: ['theirs', 'shell'] } } })
  })
})

describe('node.delete', () => {
  it("refuses the person's running terminal at Collaborator: nothing written or stopped", async () => {
    const t = setup()
    t.write.mockClear()
    expectEndSessionRefusal(
      await t.invoke('node.delete', { nodeId: 'theirs' }, 'collaborator'),
      'node.delete',
    )
    expect(t.write).not.toHaveBeenCalled()
    expect(t.killExactSession).not.toHaveBeenCalled()
    expect(t.nodeIds()).toContain('theirs')
  })

  it('closes its own terminal, a note and an exited terminal, saying what happened to each session', async () => {
    const t = setup()
    const result = await t.invoke(
      'node.delete',
      { nodeIds: ['mine', 'note', 'theirs-exited'] },
      'collaborator',
    )
    expect(result).toMatchObject({
      ok: true,
      value: {
        changed: 3,
        failed: 0,
        results: [
          { target: 'mine', ok: true, session: 'stopped', runtimeCleanup: { attempted: true } },
          { target: 'note', ok: true, session: 'none' },
          { target: 'theirs-exited', ok: true, session: 'none' },
        ],
      },
    })
    expect(t.killExactSession).toHaveBeenCalledWith('mine-session')
  })

  it('reports a refused row in a bulk delete and closes the rest', async () => {
    const t = setup()
    const result = await t.invoke('node.delete', { nodeIds: ['theirs', 'note'] }, 'collaborator')
    expect(result).toMatchObject({
      ok: true,
      value: {
        changed: 1,
        failed: 1,
        results: [
          {
            target: 'theirs',
            ok: false,
            changed: false,
            node: { id: 'theirs', runningSession: true },
            error: { code: 'common.forbidden', reason: 'not_created_by_caller' },
          },
          { target: 'note', ok: true, changed: true, session: 'none' },
        ],
      },
    })
    expect(t.nodeIds()).toContain('theirs')
    expect(t.nodeIds()).not.toContain('note')
    expect(t.killExactSession).not.toHaveBeenCalled()
  })

  it('shows the refusal in a dry run, which reads the same live session the real run stops', async () => {
    const t = setup()
    const preview = await t.invoke(
      'node.delete',
      { nodeIds: ['theirs', 'mine'], dryRun: true },
      'collaborator',
    )
    expect(preview).toMatchObject({
      ok: true,
      value: {
        dryRun: true,
        results: [
          { target: 'theirs', ok: false, node: { runningSession: true } },
          { target: 'mine', ok: true, node: { runningSession: true } },
        ],
      },
    })
    const real = await t.invoke('node.delete', { nodeId: 'mine' }, 'collaborator')
    expect(real).toMatchObject({
      ok: true,
      value: { session: 'stopped', runtimeCleanup: { attempted: true, ok: true } },
    })
  })

  it("closes the person's running terminal from the person's own shell", async () => {
    const t = setup()
    expect(await t.invoke('node.delete', { nodeId: 'theirs' }, 'shell')).toMatchObject({
      ok: true,
      value: { session: 'stopped' },
    })
  })

  it('refuses it per row from a terminal another session started', async () => {
    const t = setup()
    expectTerminalRefusal(
      await t.invoke('node.delete', { nodeId: 'theirs' }, 'startedTerminal'),
      'node.delete',
    )
    const bulk = await t.invoke('node.delete', { nodeIds: ['theirs', 'note'] }, 'startedTerminal')
    expect(bulk).toMatchObject({
      ok: true,
      value: {
        failed: 1,
        results: [
          { target: 'theirs', ok: false, error: { reason: 'not_created_by_caller' } },
          { target: 'note', ok: true },
        ],
      },
    })
    expect(
      (bulk as { value: { results: { error?: { message: string } }[] } }).value.results[0].error
        ?.message,
    ).toMatch(/^node\.delete would end a session this terminal did not start;/)
  })

  it('closes the window but reports stop_failed when the kill is not confirmed, as agent stop does', async () => {
    const t = setup()
    t.killExactSession.mockImplementation(async () => {
      throw new Error('remote Worker unreachable')
    })
    const result = await t.invoke('node.delete', { nodeIds: ['theirs', 'note'] }, 'operator')
    expect(result).toMatchObject({
      ok: true,
      value: {
        changed: 2,
        failed: 0,
        warnings: ['runtime_stop_failed'],
        results: [
          {
            target: 'theirs',
            ok: true,
            session: 'stop_failed',
            runtimeCleanup: { attempted: true, ok: false },
          },
          { target: 'note', ok: true, session: 'none' },
        ],
      },
    })
    expect(t.nodeIds()).not.toContain('theirs')
  })

  it("closes the person's running terminal at Operator", async () => {
    const t = setup()
    expect(await t.invoke('node.delete', { nodeId: 'theirs' }, 'operator')).toMatchObject({
      ok: true,
      value: { session: 'stopped' },
    })
  })
})

describe('space.archive', () => {
  it("refuses a Space holding the person's running terminal at Collaborator, writing nothing", async () => {
    const t = setup()
    t.write.mockClear()
    const result = await t.invoke(
      'space.archive',
      { spaceId: 'space', includingSelf: true },
      'collaborator',
    )
    expectEndSessionRefusal(result, 'space.archive')
    expect(result).toMatchObject({ error: { details: { nodeIds: ['theirs', 'shell'] } } })
    expect(t.write).not.toHaveBeenCalled()
  })

  it('answers a dry run as the real run: the same refusal, nothing written', async () => {
    const t = setup()
    t.write.mockClear()
    for (const dryRun of [true, false]) {
      const result = await t.invoke(
        'space.archive',
        { spaceId: 'space', includingSelf: true, dryRun },
        'collaborator',
      )
      expectEndSessionRefusal(result, 'space.archive')
      expect(result).toMatchObject({ error: { details: { nodeIds: ['theirs', 'shell'] } } })
    }
    expect(t.write).not.toHaveBeenCalled()
    expect(
      await t.invoke(
        'space.archive',
        { spaceId: 'space', includingSelf: true, dryRun: true },
        'operator',
      ),
    ).toMatchObject({ ok: true, value: { dryRun: true, changed: true } })
  })

  it('refuses it from a terminal another session started, without offering the Operator level', async () => {
    const t = setup()
    expectTerminalRefusal(
      await t.invoke('space.archive', { spaceId: 'space', includingSelf: true }, 'startedTerminal'),
      'space.archive',
    )
  })

  it("archives it from the person's own shell", async () => {
    const t = setup()
    expect(
      await t.invoke('space.archive', { spaceId: 'space', includingSelf: true }, 'shell'),
    ).toMatchObject({ ok: true })
  })

  it('archives it at Operator and reports each stopped session', async () => {
    const t = setup()
    const result = await t.invoke(
      'space.archive',
      { spaceId: 'space', includingSelf: true },
      'operator',
    )
    expect(result).toMatchObject({ ok: true })
    const sessions = (result as { value: { sessions: { nodeId: string; session?: string }[] } })
      .value.sessions
    expect(Object.fromEntries(sessions.map(row => [row.nodeId, row.session]))).toEqual({
      self: 'stopped',
      mine: 'stopped',
      theirs: 'stopped',
      'theirs-exited': 'none',
      shell: 'stopped',
    })
  })
})

describe('the declared errors of the stop operations', () => {
  it('include every code their refusals throw', async () => {
    const t = setup()
    const refusals = [
      ['session.stopNode', { nodeId: 'theirs', sessionId: 'theirs-session' }],
      ['session.kill', { sessionId: 'theirs-session' }],
      ['session.kill', { sessionId: 'loose-session' }],
      // The caller's own session without includingSelf (assertNotCallerUnlessIncluded).
      ['session.stopNode', { nodeId: 'self', sessionId: 'self-session' }],
    ] as const
    for (const [id, payload] of refusals) {
      // eslint-disable-next-line no-await-in-loop -- One refusal after another.
      const result = await t.invoke(id, payload, 'collaborator')
      expect(result.ok, `${id} ${JSON.stringify(payload)}`).toBe(false)
      const code = (result as { error: { code: string } }).error.code
      const operation = getControlSurfaceOperation(id)
      expect(operation?.contract).toBe('schema')
      expect(
        operation?.contract === 'schema' ? operation.errors : [],
        `${id} throws ${code}`,
      ).toContain(code)
    }
  })
})
