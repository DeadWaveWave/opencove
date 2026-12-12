// @vitest-environment node
import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import {
  createTerminalRunRegistry,
  registerTerminalHandlers,
} from '../../../src/app/main/controlSurface/handlers/terminalHandlers'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import {
  SESSION_GRANT_POLICY,
  sessionGrantRule,
} from '../../../src/app/main/controlSurface/http/sessionGrantPolicy'
import type { RequestAuth } from '../../../src/app/main/controlSurface/http/requestAuth'
import type { PtyStreamHub } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamHub'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import { terminalSendOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/terminal'
import type { NodeLineageRecord } from '../../../src/contexts/workspace/domain/nodeLineage'
import type { GetNodeResult, ListNodesResult } from '../../../src/shared/contracts/dto/nodeControl'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

const ENDED_AT = '2026-11-29T10:00:00.000Z'

function node(id: string, kind: string, sessionId: string | null, extra = {}) {
  return {
    id,
    title: id,
    titlePinnedByUser: false,
    position: { x: 0, y: 0 },
    width: 520,
    height: 360,
    kind,
    status: null,
    startedAt: '2026-11-29T09:00:00.000Z',
    endedAt: null,
    exitCode: null,
    lastError: null,
    scrollback: null,
    agent: null,
    task: null,
    sessionId,
    ...extra,
  }
}

const lineage = (nodeId: string, spawnedBy: string, depth = 2): NodeLineageRecord => ({
  nodeId,
  spawnedBy,
  rootNodeId: 'root',
  lineageDepth: depth,
})

async function setup() {
  const store = createInMemoryPersistenceStore()
  const state = createMinimalState('/repo', 'project', 'space')
  state.workspaces[0].nodes = [
    node('caller', 'agent', 's-caller'),
    node('own', 'terminal', 's-own'),
    node('grandchild', 'terminal', 's-grandchild'),
    node('sibling', 'terminal', 's-sibling'),
    node('user', 'terminal', 's-user'),
    node('hosting', 'terminal', 's-hosting'),
    node('helper', 'agent', 's-helper'),
    node('ended', 'terminal', 's-ended', { exitCode: 3, endedAt: ENDED_AT }),
    node('restarted', 'terminal', 's-gone'),
  ] as never
  await store.writeAppState(state)
  const rows = new Map([
    ['caller', lineage('caller', 'parent', 3)],
    ['own', lineage('own', 'caller', 4)],
    ['helper', lineage('helper', 'caller', 4)],
    ['grandchild', lineage('grandchild', 'helper', 5)],
    ['sibling', lineage('sibling', 'parent', 3)],
    ['hosting', lineage('hosting', 'caller', 4)],
  ])
  store.nodeLineage = {
    readMany: async ids =>
      new Map(ids.flatMap(id => (rows.has(id) ? [[id, rows.get(id)!] as const] : []))),
  }
  const writes: { sessionId: string; data: string }[] = []
  const running = new Set([
    's-caller',
    's-own',
    's-grandchild',
    's-sibling',
    's-user',
    's-hosting',
    's-helper',
  ])
  const hub = {
    isSessionActive: (id: string) => running.has(id),
    observeSessionProcess: (id: string) =>
      running.has(id)
        ? { status: 'running' as const, exitCode: null }
        : id === 's-ended'
          ? { status: 'exited' as const, exitCode: 3 }
          : null,
    observeAgentState: (id: string) =>
      id === 's-hosting'
        ? ({ state: 'working' } as ReturnType<PtyStreamHub['observeAgentState']>)
        : null,
    listTerminalAgentActivityMetadata: () => ({ entries: [] }),
    writeAutomation: async (input: {
      sessionId: string
      data: string
      assertActive: () => void
      validateBinding: () => Promise<void>
    }) => {
      await input.validateBinding()
      input.assertActive()
      writes.push({ sessionId: input.sessionId, data: input.data })
    },
  }
  const surface = createControlSurface()
  registerTerminalHandlers(surface, {
    getPersistenceStore: async () => store,
    ptyStreamHub: hub as unknown as PtyStreamHub,
  })
  const terminalRuns = createTerminalRunRegistry(hub as unknown as PtyStreamHub)
  terminalRuns.noteCommand('own', 's-own', 'npm test')
  registerNodeControlHandlers(surface, {
    topology: {
      listEndpoints: async () => ({ endpoints: [] }),
      listMounts: async () => ({ mounts: [] }),
    } as unknown as WorkerTopologyStore,
    getPersistenceStore: async () => store,
    terminalRuns,
  })
  const grant = new SessionGrantRegistry(() => true).issue({
    projectId: 'project',
    spaceId: 'space',
    nodeId: 'caller',
    sessionId: 's-caller',
  }).grant
  const send = (auth: RequestAuth | undefined, payload: unknown) =>
    surface.invoke(
      { now: () => new Date(), requestAuth: auth },
      { kind: 'command', id: 'terminal.send', payload },
    )
  const query = (id: 'node.get' | 'node.list', payload: unknown) =>
    surface.invoke({ now: () => new Date() }, { kind: 'query', id, payload })
  return { send, query, writes, grantAuth: { kind: 'session-grant', grant } as RequestAuth }
}

describe('terminal.send', () => {
  it('exports a strict JSON Schema and rejects unknown fields and oversized input', () => {
    expect(z.toJSONSchema(terminalSendOperation.input, { io: 'input' })).toMatchObject({
      additionalProperties: false,
      required: ['nodeId', 'data'],
    })
    expect(
      terminalSendOperation.input.safeParse({ nodeId: 'n', data: 'x', extra: 1 }).success,
    ).toBe(false)
    expect(terminalSendOperation.input.safeParse({ nodeId: ' ', data: 'x' }).success).toBe(false)
    expect(terminalSendOperation.input.safeParse({ nodeId: 'n', data: '' }).success).toBe(false)
    expect(() =>
      terminalSendOperation.normalize({ nodeId: 'n', data: 'x'.repeat(32 * 1024 + 1) }),
    ).toThrow()
  })

  it('is a constrained grant operation; session.writeNode is denied below the Operator level', () => {
    expect(SESSION_GRANT_POLICY['terminal.send'].access).toBe('constrained')
    expect(SESSION_GRANT_POLICY['session.writeNode'].access).toBe('deny')
    expect(sessionGrantRule('session.writeNode', 'operator').access).toBe('allow')
  })

  it.each([
    ['a terminal the caller created', 'own', true, null],
    ['a terminal an agent the caller started created', 'grandchild', true, null],
    ['a terminal a sibling created', 'sibling', true, 'common.forbidden'],
    ['a terminal the user created', 'user', true, 'common.forbidden'],
    ['the caller itself', 'caller', true, 'node.unsupported_operation'],
    ['a self-created terminal hosting an agent', 'hosting', true, 'node.unsupported_operation'],
    ['an agent node the caller created', 'helper', true, 'node.unsupported_operation'],
    ['an exited terminal the caller did not create', 'ended', true, 'common.forbidden'],
    ['a missing node', 'missing', true, 'node.not_found'],
    ['any plain terminal for a bearer caller', 'user', false, null],
    [
      'a terminal hosting an agent for a bearer caller',
      'hosting',
      false,
      'node.unsupported_operation',
    ],
    ['an exited terminal for a bearer caller', 'ended', false, 'session.not_found'],
  ])('%s', async (_label, nodeId, asGrant, code) => {
    const f = await setup()
    const result = await f.send(asGrant ? f.grantAuth : { kind: 'bearer' }, {
      nodeId,
      data: 'echo hi\r',
    })
    if (code === null) {
      expect(result).toMatchObject({
        ok: true,
        value: { nodeId, sessionId: `s-${nodeId}`, accepted: true },
      })
      expect(f.writes).toEqual([{ sessionId: `s-${nodeId}`, data: 'echo hi\r' }])
      return
    }
    expect(result).toMatchObject({ ok: false, error: { code } })
    expect(f.writes).toEqual([])
  })

  it.each([
    ['a terminal the user created', 'user', null],
    ['a terminal a sibling created', 'sibling', null],
    ['a terminal the caller created', 'own', null],
    ['the caller itself', 'caller', 'node.unsupported_operation'],
    ['a terminal hosting an agent', 'hosting', 'node.unsupported_operation'],
    ['an agent node', 'helper', 'node.unsupported_operation'],
    ['an exited terminal', 'ended', 'session.not_found'],
  ])(
    'at the Operator level a grant types where a bearer caller does: %s',
    async (_label, nodeId, code) => {
      const f = await setup()
      const operator = {
        ...f.grantAuth,
        control: { level: 'operator', setting: 'operator', hostsAgent: true },
      } as RequestAuth
      const result = await f.send(operator, { nodeId, data: 'echo hi\r' })
      if (code === null) {
        expect(result).toMatchObject({
          ok: true,
          value: { nodeId, sessionId: `s-${nodeId}`, accepted: true },
        })
        expect(f.writes).toEqual([{ sessionId: `s-${nodeId}`, data: 'echo hi\r' }])
        return
      }
      expect(result).toMatchObject({ ok: false, error: { code } })
      expect(f.writes).toEqual([])
    },
  )

  it('names the next command in a refusal for an agent', async () => {
    const f = await setup()
    const result = await f.send({ kind: 'bearer' }, { nodeId: 'helper', data: 'hi' })
    expect(result).toMatchObject({
      ok: false,
      error: { debugMessage: expect.stringContaining('opencove agent prompt') },
    })
  })
})

describe('terminal run record in node DTOs', () => {
  it('reports running, exited from the durable record, and unknown for an unobservable session', async () => {
    const f = await setup()
    const get = async (nodeId: string) => {
      const result = await f.query('node.get', { nodeId })
      if (!result.ok) {
        throw new Error(JSON.stringify(result.error))
      }
      return (result.value as GetNodeResult).node.terminal
    }
    expect(await get('own')).toEqual({
      state: 'running',
      sessionId: 's-own',
      exitCode: null,
      startedAt: '2026-11-29T09:00:00.000Z',
      endedAt: null,
      command: 'npm test',
    })
    expect(await get('ended')).toMatchObject({ state: 'exited', exitCode: 3, endedAt: ENDED_AT })
    expect(await get('restarted')).toMatchObject({ state: 'unknown', exitCode: null })
    const caller = await f.query('node.get', { nodeId: 'caller' })
    expect(caller.ok && (caller.value as GetNodeResult).node.terminal).toBeUndefined()
  })

  it('lists the run record for every terminal', async () => {
    const f = await setup()
    const result = await f.query('node.list', { projectId: 'project', kind: 'terminal' })
    expect(result.ok).toBe(true)
    const nodes = (result.value as ListNodesResult).nodes
    expect(Object.fromEntries(nodes.map(n => [n.id, n.terminal?.state]))).toMatchObject({
      own: 'running',
      ended: 'exited',
      restarted: 'unknown',
    })
  })
})

describe('terminal run registry', () => {
  it('remembers the shell a command was given, for the session it started', () => {
    const hub = { observeSessionProcess: () => ({ status: 'running', exitCode: null }) }
    const runs = createTerminalRunRegistry(hub as unknown as PtyStreamHub)
    runs.noteCommand('node-1', 's-1', 'npm test', '/bin/sh')
    runs.noteCommand('node-2', 's-2', 'npm test')
    expect(runs.observe('node-1', 's-1')).toMatchObject({ command: 'npm test', shell: '/bin/sh' })
    expect(runs.observe('node-2', 's-2')).toMatchObject({ command: 'npm test', shell: null })
    // Another session of the same node is not the one the command started.
    expect(runs.observe('node-1', 's-9')).toMatchObject({ command: null, shell: null })
  })
})
