// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import { responseForCaller } from '../../../src/app/main/controlSurface/http/sessionGrantResultRedaction'
import { registerOperation } from '../../../src/app/main/controlSurface/registerOperation'
import { nodeGetOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/node'
import {
  sessionFinalMessageOperation,
  sessionGetOperation,
} from '../../../src/shared/contracts/controlSurface/operations/domains/session'
import { agentListSessionsOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/agent'

const session = (id: string, sessionId: string | null) => ({
  id,
  provider: 'codex',
  sessionId,
  model: null,
  directory: '/repo',
  startedAt: '2026-12-01T00:00:00.000Z',
  lastRunAt: '2026-12-01T00:00:00.000Z',
  endedAt: '2026-12-01T01:00:00.000Z',
  exitCode: 0,
  status: 'exited',
})
const detail = {
  node: {
    id: 'task',
    kind: 'task',
    data: { kind: 'task', agentSessions: [session('a', 'resume-123'), session('b', null)] },
  },
}

function setup() {
  const surface = createControlSurface()
  registerOperation(surface, nodeGetOperation, {
    handle: async () => structuredClone(detail) as never,
    defaultErrorCode: 'common.unexpected',
  })
  const base = createControlSurfaceHttpServerContext({
    enableWebShell: false,
    ptyProtocolVersion: 1,
    replayWindowMaxBytes: 10,
  })
  const { grant } = new SessionGrantRegistry(() => true).issue(
    { projectId: 'project', spaceId: 'space', nodeId: 'self', sessionId: 'self-session' },
    new Date('2026-12-01T00:00:00.000Z'),
  )
  return async (level: 'collaborator' | 'operator' | null) => {
    const ctx = {
      ...base,
      ...(level
        ? {
            requestAuth: {
              kind: 'session-grant' as const,
              grant,
              control: { level, setting: level },
            },
          }
        : {}),
    }
    // What the caller receives: the transport's own last step on the result.
    return responseForCaller(
      ctx.requestAuth,
      'node.get',
      await surface.invoke(ctx, { kind: 'query', id: 'node.get', payload: { nodeId: 'task' } }),
    )
  }
}

it.each(['collaborator', 'operator'] as const)(
  'an agent at the %s level reads resumable in place of the provider resume id',
  async level => {
    const result = (await setup()(level)) as {
      value: { node: { data: { agentSessions: Record<string, unknown>[] } } }
    }
    const rows = result.value.node.data.agentSessions
    expect(rows.map(row => row.resumable)).toEqual([true, false])
    for (const row of rows) {
      expect(row).not.toHaveProperty('sessionId')
    }
    expect(JSON.stringify(result)).not.toContain('resume-123')
    expect(rows[0]).toMatchObject({ id: 'a', provider: 'codex', status: 'exited' })
  },
)

it('an agent reads that a session of a removed agent cannot be resumed', () => {
  const past = { ...session('a', 'resume-123'), provider: 'gemini' }
  const sent = responseForCaller({ kind: 'session-grant' }, 'node.get', {
    ok: true,
    value: { agentSessions: [past], archived: { provider: 'gemini', resumeSessionId: 'x' } },
  })
  expect(sent.value).toMatchObject({
    agentSessions: [{ provider: 'gemini', resumable: false }],
    archived: { provider: 'gemini', resumable: false },
  })
})

it('a person (bearer or desktop) keeps the id', async () => {
  expect(await setup()(null)).toMatchObject({
    ok: true,
    value: {
      node: { data: { agentSessions: [{ sessionId: 'resume-123' }, { sessionId: null }] } },
    },
  })
})

it('an operation invoked inside the Worker for a grant reads the id it has to save', async () => {
  // "node create agent" launches through session.launchAgent with the caller's own context and
  // stores the launched resume id on the node: only the response to the grant may hide it.
  const surface = createControlSurface()
  registerOperation(surface, sessionGetOperation, {
    handle: async () => ({ sessionId: 'agent-session', resumeSessionId: 'resume-123' }) as never,
    defaultErrorCode: 'common.unexpected',
  })
  const { grant } = new SessionGrantRegistry(() => true).issue(
    { projectId: 'project', spaceId: 'space', nodeId: 'self', sessionId: 'self-session' },
    new Date('2026-12-01T00:00:00.000Z'),
  )
  const ctx = {
    ...createControlSurfaceHttpServerContext({
      enableWebShell: false,
      ptyProtocolVersion: 1,
      replayWindowMaxBytes: 10,
    }),
    requestAuth: {
      kind: 'session-grant' as const,
      grant,
      control: { level: 'collaborator' as const, setting: 'collaborator' as const },
    },
  }
  const request = {
    kind: 'query' as const,
    id: 'session.get',
    payload: { sessionId: 'agent-session' },
  }
  const inside = await surface.invoke(ctx, request)
  expect(inside).toMatchObject({ ok: true, value: { resumeSessionId: 'resume-123' } })
  const sent = responseForCaller(ctx.requestAuth, request.id, inside)
  expect(sent).toMatchObject({ ok: true, value: { resumable: true } })
  expect(JSON.stringify(sent)).not.toContain('resume-123')
})

/** Every grant-readable result that carries a provider resume id, as its handler returns it. */
const RESULTS = {
  'session.get': {
    payload: { sessionId: 'agent-session' },
    value: {
      sessionId: 'agent-session',
      provider: 'claude-code',
      startedAt: '2026-12-01T00:00:00.000Z',
      cwd: '/repo',
      prompt: 'Review the notes',
      model: null,
      effectiveModel: null,
      executionContext: {},
      resumeSessionId: 'resume-123',
      command: 'claude --resume resume-123',
      args: ['--resume', 'resume-123'],
    },
    kept: { sessionId: 'agent-session', resumable: true, args: ['--resume', '[redacted]'] },
  },
  'session.finalMessage': {
    payload: { sessionId: 'agent-session' },
    value: {
      sessionId: 'agent-session',
      provider: 'codex',
      startedAt: null,
      cwd: '/repo',
      resumeSessionId: 'resume-123',
      message: 'Done.',
    },
    kept: { sessionId: 'agent-session', resumable: true, message: 'Done.' },
  },
  'agent.listSessions': {
    payload: { provider: 'codex', cwd: '/repo' },
    value: {
      provider: 'codex',
      cwd: '/repo',
      sessions: [
        {
          sessionId: 'resume-123',
          provider: 'codex',
          cwd: '/repo',
          title: 'Review',
          startedAt: null,
          updatedAt: null,
          source: 'cli',
        },
      ],
    },
    kept: { provider: 'codex', sessions: [{ title: 'Review', resumable: true }] },
  },
} as const

describe.each(Object.keys(RESULTS) as (keyof typeof RESULTS)[])('%s', id => {
  const { payload, value, kept } = RESULTS[id]
  async function call(level: 'collaborator' | 'operator' | null) {
    const surface = createControlSurface()
    const operation = {
      'session.get': sessionGetOperation,
      'session.finalMessage': sessionFinalMessageOperation,
      'agent.listSessions': agentListSessionsOperation,
    }[id]
    registerOperation(surface, operation as typeof sessionGetOperation, {
      handle: async () => structuredClone(value) as never,
      defaultErrorCode: 'common.unexpected',
    })
    const { grant } = new SessionGrantRegistry(() => true).issue(
      { projectId: 'project', spaceId: 'space', nodeId: 'self', sessionId: 'self-session' },
      new Date('2026-12-01T00:00:00.000Z'),
    )
    const ctx = {
      ...createControlSurfaceHttpServerContext({
        enableWebShell: false,
        ptyProtocolVersion: 1,
        replayWindowMaxBytes: 10,
      }),
      ...(level
        ? {
            requestAuth: {
              kind: 'session-grant' as const,
              grant,
              control: { level, setting: level },
            },
          }
        : {}),
    }
    return responseForCaller(
      ctx.requestAuth,
      id,
      await surface.invoke(ctx, { kind: operation.kind, id, payload }),
    )
  }

  it.each(['collaborator', 'operator'] as const)(
    'never shows the resume id to a grant at the %s level',
    async level => {
      const result = await call(level)
      expect(result).toMatchObject({ ok: true, value: kept })
      expect(JSON.stringify(result)).not.toContain('resume-123')
    },
  )

  it('keeps it for a person', async () => {
    expect(await call(null)).toEqual(expect.objectContaining({ ok: true, value }))
  })
})

it('the bytes of a file reach an agent as they are', () => {
  const value = { bytes: new Uint8Array([137, 80]) }
  const auth = { kind: 'session-grant' }

  const sent = responseForCaller(auth, 'filesystem.readFileBytes', { ok: true, value })
  const besideAnId = responseForCaller(auth, 'node.get', {
    ok: true,
    value: { ...value, resumeSessionId: 'conversation-1' },
  })

  expect(sent.value).toBe(value)
  expect(besideAnId.value).toEqual({ ...value, resumable: true })
})
