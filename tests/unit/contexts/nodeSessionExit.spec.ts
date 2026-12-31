import { describe, expect, it } from 'vitest'
import { recordAgentSessionExits } from '../../../src/contexts/workspace/application/nodeControl/nodeSessionExit'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'

const base = {
  title: 't',
  position: { x: 0, y: 0 },
  width: 1,
  height: 1,
  labelColorOverride: null,
  startedAt: null,
  endedAt: null,
  exitCode: null,
  lastError: null,
  agent: null,
  task: null,
  scrollback: null,
}

function storeOf(nodes: Record<string, unknown>[] | null): NodeControlAppStateStore {
  const state = nodes
    ? ({
        formatVersion: 1,
        activeWorkspaceId: 'p',
        settings: {},
        workspaces: [{ id: 'p', name: 'p', path: '/', spaces: [], nodes }],
      } as unknown as NodeControlAppState)
    : null
  return {
    readAppState: async () => state,
    readAppStateRevision: async () => 1,
    writeAppState: async () => ({ ok: true, level: 'full', bytes: 1, revision: 2 }),
  }
}

describe('recordAgentSessionExits outcomes', () => {
  it('classifies each exit so only a missing binding stays pending', async () => {
    const store = storeOf([
      { ...base, id: 'bound', kind: 'agent', sessionId: 's-bound', status: 'running' },
      { ...base, id: 'done', kind: 'agent', sessionId: 's-done', status: 'exited' },
      { ...base, id: 'shell', kind: 'terminal', sessionId: 's-shell', status: null },
      {
        ...base,
        id: 'ended-shell',
        kind: 'terminal',
        sessionId: 's-ended',
        status: null,
        exitCode: 0,
        endedAt: '2026-11-29T09:00:00.000Z',
      },
    ])
    const exits = ['s-bound', 's-done', 's-shell', 's-ended', 's-nobody'].map(sessionId => ({
      sessionId,
      exitCode: 1,
      endedAt: '2026-11-29T10:00:00.000Z',
    }))
    expect(await recordAgentSessionExits({ store, exits })).toEqual([
      { sessionId: 's-bound', outcome: 'recorded' },
      { sessionId: 's-done', outcome: 'already_terminal' },
      { sessionId: 's-shell', outcome: 'recorded' },
      { sessionId: 's-ended', outcome: 'already_terminal' },
      { sessionId: 's-nobody', outcome: 'no_bound_node' },
    ])
  })

  it('leaves the task of an agent that ended as it is', async () => {
    const task = { status: 'doing', linkedAgentNodeId: 'agent' }
    const nodes = [
      { ...base, id: 'agent', kind: 'agent', sessionId: 's', status: 'running' },
      { ...base, id: 'task', kind: 'task', sessionId: '', status: null, task },
    ]
    const store = storeOf(nodes)
    let written: NodeControlAppState | undefined
    const writeAppState: NodeControlAppStateStore['writeAppState'] = async (state, ...rest) => {
      written = state as NodeControlAppState
      return await store.writeAppState(state, ...rest)
    }
    await recordAgentSessionExits({
      store: { ...store, writeAppState },
      exits: [{ sessionId: 's', exitCode: 0, endedAt: '2026-11-29T10:00:00.000Z' }],
    })
    expect(written?.workspaces[0].nodes).toMatchObject([{ status: 'exited' }, { task }])
  })

  it('reports no bound node when the Worker has no persisted state', async () => {
    expect(
      await recordAgentSessionExits({
        store: storeOf(null),
        exits: [{ sessionId: 's', exitCode: 0, endedAt: '2026-11-29T10:00:00.000Z' }],
      }),
    ).toEqual([{ sessionId: 's', outcome: 'no_bound_node' }])
  })
})
