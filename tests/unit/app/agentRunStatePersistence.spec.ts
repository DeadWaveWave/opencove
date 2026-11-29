import { expect, it } from 'vitest'
import { withAgentRunBindings } from '../../../src/app/main/controlSurface/agentRunStatePersistence'
import { AgentRunStateRegistry } from '../../../src/contexts/agent/application/AgentRunStateRegistry'
import { AgentRunStateRuntime } from '../../../src/contexts/agent/application/AgentRunStateRuntime'
import { normalizePersistedAppState } from '../../../src/platform/persistence/sqlite/normalize'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from '../../contract/controlSurface/controlSurfaceHttpServer.sessionStreaming.testUtils'

it('projects only successful durable bindings and never restores a persisted run state', async () => {
  const registry = new AgentRunStateRegistry({
    epoch: 'w',
    now: () => 1,
    createTurnId: () => 't',
    schedule: () => () => {},
  })
  const runtime = new AgentRunStateRuntime(registry, () => 1)
  const store = createInMemoryPersistenceStore()
  const initial = createMinimalState('/project', 'p', 'space')
  const state = (sessionId: string) => ({
    ...initial,
    workspaces: initial.workspaces.map(workspace => ({
      ...workspace,
      spaces: workspace.spaces.map(space => ({ ...space, nodeIds: ['node'] })),
      nodes: [
        {
          id: 'node',
          kind: 'agent',
          title: 'Agent',
          sessionId,
          status: 'standby',
          position: { x: 0, y: 0 },
          width: 600,
          height: 400,
        },
      ],
    })),
  })
  await store.writeAppState(state('old'))
  const getStore = withAgentRunBindings(async () => store, runtime)
  const [first, second] = await Promise.all([getStore(), getStore()])
  expect(first).toBe(second)
  expect(registry.list().agents).toEqual([])
  runtime.metadata({ sessionId: 'old', resumeSessionId: null, agentProvider: 'codex' })
  expect(registry.get({ nodeId: 'node' })).toMatchObject({ sessionId: 'old', state: 'unknown' })
  expect(registry.list({ projectId: 'p', spaceId: 'space' }).agents).toHaveLength(1)
  runtime.metadata({ sessionId: 'new', resumeSessionId: null, agentProvider: 'codex' })
  await first.writeAppState(state('new'))
  expect(registry.get({ nodeId: 'node' })?.sessionId).toBe('new')
  expect(registry.get({ sessionId: 'old' })?.nodeId).toBeNull()
  expect((await first.writeAppState({ ...initial, workspaces: [] })).ok).toBe(false)
  expect(registry.get({ nodeId: 'node' })?.sessionId).toBe('new')
  runtime.dispose()
})

it('projects bindings through the lineage-aware commit and leaves rejected commits unchanged', async () => {
  const registry = new AgentRunStateRegistry({
    epoch: 'lineage',
    now: () => 1,
    createTurnId: () => 'turn',
    schedule: () => () => {},
  })
  const runtime = new AgentRunStateRuntime(registry, () => 1)
  const store = createInMemoryPersistenceStore()
  let accept = true
  store.commitCreatedNodeState = async (state, options) =>
    accept
      ? store.writeAppState(state, options)
      : { ok: false, reason: 'unknown', error: { code: 'persistence.invalid_state' } }
  const wrapped = await withAgentRunBindings(async () => store, runtime)()
  const initial = createMinimalState('/repo', 'p', 'space')
  const state = {
    ...initial,
    workspaces: [
      {
        ...initial.workspaces[0],
        nodes: [{ id: 'child', kind: 'agent', sessionId: 'session', title: 'Child' }],
      },
    ],
  }
  runtime.metadata({ sessionId: 'session', resumeSessionId: null, agentProvider: 'codex' })
  await wrapped.commitCreatedNodeState!(state, {
    expectedRevision: 0,
    lineage: { nodeId: 'child', spawnedBy: 'parent', rootNodeId: 'parent', lineageDepth: 2 },
  })
  expect(registry.get({ nodeId: 'child' })).toMatchObject({ sessionId: 'session' })
  accept = false
  await wrapped.commitCreatedNodeState!(initial, {
    expectedRevision: 1,
    lineage: { nodeId: 'other', spawnedBy: 'parent', rootNodeId: 'parent', lineageDepth: 2 },
  })
  expect(registry.get({ nodeId: 'child' })).toMatchObject({ sessionId: 'session' })
  runtime.dispose()
})

it('projects the effective runtime session after a corrected lineage creation commit', async () => {
  const registry = new AgentRunStateRegistry({
    epoch: 'corrected',
    now: () => 1,
    createTurnId: () => 'turn',
    schedule: () => () => {},
  })
  const runtime = new AgentRunStateRuntime(registry, () => 1)
  try {
    const store = createInMemoryPersistenceStore()
    const initial = createMinimalState('/repo', 'project', 'space')
    const submitted = {
      ...initial,
      workspaces: [
        {
          ...initial.workspaces[0],
          nodes: [{ id: 'child', kind: 'agent', title: 'Claude', sessionId: 'stale' }],
        },
      ],
    }
    const effectiveState = normalizePersistedAppState(submitted)!
    effectiveState.workspaces[0].nodes[0].sessionId = 'canonical'
    store.commitCreatedNodeState = async (_state, options) => {
      const result = await store.writeAppState(effectiveState, options)
      return result.ok ? { ...result, revision: 1, corrected: true, effectiveState } : result
    }
    const wrapped = await withAgentRunBindings(async () => store, runtime)()
    for (const sessionId of ['stale', 'canonical']) {
      runtime.metadata({ sessionId, resumeSessionId: null, agentProvider: 'claude-code' })
    }
    expect(
      await wrapped.commitCreatedNodeState!(submitted, {
        expectedRevision: 0,
        lineage: { nodeId: 'child', spawnedBy: 'parent', rootNodeId: 'parent', lineageDepth: 2 },
      }),
    ).toMatchObject({ ok: true, revision: 1, corrected: true, effectiveState })
    expect(registry.get({ nodeId: 'child' })).toMatchObject({ sessionId: 'canonical' })
    expect(registry.get({ sessionId: 'stale' })?.nodeId).toBeNull()
  } finally {
    runtime.dispose()
  }
})

it('reports every successful commit path to onCommitted with the normalized state, and nothing else', async () => {
  const registry = new AgentRunStateRegistry({
    epoch: 'committed',
    now: () => 1,
    createTurnId: () => 'turn',
    schedule: () => () => {},
  })
  const runtime = new AgentRunStateRuntime(registry, () => 1)
  try {
    const store = createInMemoryPersistenceStore()
    const initial = createMinimalState('/repo', 'project', 'space')
    const withSession = (sessionId: string) => ({
      ...initial,
      workspaces: [
        {
          ...initial.workspaces[0],
          nodes: [{ id: 'node', kind: 'agent', title: 'Agent', sessionId }],
        },
      ],
    })
    let acceptCreate = true
    store.commitCreatedNodeState = async (state, options) =>
      acceptCreate
        ? store.writeAppState(state, options)
        : { ok: false, reason: 'unknown', error: { code: 'persistence.invalid_state' } }
    const activated = withSession('activated')
    store.activateManagedClaudeRuntime = (async () => ({
      status: 'committed',
      effectiveState: activated,
    })) as unknown as NonNullable<typeof store.activateManagedClaudeRuntime>
    const committed: (string | null | undefined)[] = []
    const wrapped = await withAgentRunBindings(
      async () => store,
      runtime,
      state => {
        committed.push(state.workspaces[0]?.nodes[0]?.sessionId)
      },
    )()
    const seen = () => committed.splice(0)

    expect((await wrapped.writeAppState(withSession('written'))).ok).toBe(true)
    expect(seen()).toEqual(['written'])
    expect(
      (
        await wrapped.commitCreatedNodeState!(withSession('created'), {
          expectedRevision: 1,
          lineage: { nodeId: 'node', spawnedBy: 'p', rootNodeId: 'p', lineageDepth: 2 },
        })
      ).ok,
    ).toBe(true)
    expect(seen()).toEqual(['created'])
    expect((await wrapped.writeWorkspaceStateRaw(JSON.stringify(withSession('raw')))).ok).toBe(true)
    expect(seen()).toEqual(['raw'])
    await wrapped.activateManagedClaudeRuntime!({} as never)
    expect(seen()).toEqual(['activated'])

    acceptCreate = false
    await wrapped.commitCreatedNodeState!(withSession('rejected'), {
      expectedRevision: 9,
      lineage: { nodeId: 'node', spawnedBy: 'p', rootNodeId: 'p', lineageDepth: 2 },
    })
    expect(
      (await wrapped.writeAppState({ ...initial, workspaces: [] }, { expectedRevision: 0 })).ok,
    ).toBe(false)
    expect(seen()).toEqual([])
  } finally {
    runtime.dispose()
  }
})
