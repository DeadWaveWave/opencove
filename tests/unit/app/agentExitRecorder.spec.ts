import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAgentExitRecorder } from '../../../src/app/main/controlSurface/agentExitRecorder'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
  NodeControlNode,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { createAppErrorDescriptor } from '../../../src/shared/errors/appError'

const NOW = new Date('2026-11-29T10:00:00.000Z')

function node(id: string, overrides: Partial<NodeControlNode> = {}): NodeControlNode {
  return {
    id,
    sessionId: null,
    title: id,
    position: { x: 0, y: 0 },
    width: 400,
    height: 300,
    kind: 'agent',
    labelColorOverride: null,
    status: 'running',
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    agent: null,
    task: null,
    scrollback: null,
    ...overrides,
  }
}

function createStore(nodes: NodeControlNode[]) {
  let state: NodeControlAppState = {
    formatVersion: 1,
    activeWorkspaceId: 'project',
    settings: {},
    workspaces: [
      {
        id: 'project',
        name: 'Project',
        path: '/repo',
        worktreesRoot: '',
        pullRequestBaseBranchOptions: [],
        environmentVariables: {},
        spaceArchiveRecords: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        isMinimapVisible: true,
        spaces: [],
        activeSpaceId: null,
        nodes,
      },
    ],
  }
  let revision = 1
  let conflicts = 0
  let onConflict: (() => void) | null = null
  let hold: Promise<void> | null = null
  const writes: { revision: number; state: NodeControlAppState }[] = []
  const store: NodeControlAppStateStore = {
    readAppState: async () => structuredClone(state),
    readAppStateRevision: async () => revision,
    writeAppState: async (next, options) => {
      if (hold) {
        await hold
      }
      if (conflicts > 0) {
        conflicts -= 1
        // A conflicting commit by someone else: it changes the state, not only the revision.
        onConflict?.()
        revision += 1
        return {
          ok: false,
          reason: 'unknown',
          error: createAppErrorDescriptor('persistence.invalid_state', {
            debugMessage: 'App state revision conflict (test)',
          }),
        }
      }
      if (options?.expectedRevision !== revision) {
        return {
          ok: false,
          reason: 'unknown',
          error: createAppErrorDescriptor('persistence.invalid_state', {
            debugMessage: 'App state revision conflict (stale)',
          }),
        }
      }
      state = structuredClone(next)
      revision += 1
      writes.push({ revision, state: structuredClone(state) })
      return { ok: true, level: 'full', bytes: 1, revision }
    },
  }
  return {
    store,
    writes,
    get state() {
      return state
    },
    get revision() {
      return revision
    },
    nodeById: (id: string) => state.workspaces[0].nodes.find(n => n.id === id)!,
    failNextWrites: (count: number, mutate?: () => void) => {
      conflicts = count
      onConflict = mutate ?? null
    },
    renameNode: (id: string, title: string) => {
      state = structuredClone(state)
      state.workspaces[0].nodes.find(n => n.id === id)!.title = title
    },
    holdWrites: () => {
      let release!: () => void
      hold = new Promise<void>(resolve => {
        release = resolve
      })
      return () => {
        hold = null
        release()
      }
    },
    rebind: (id: string, sessionId: string | null) => {
      state = structuredClone(state)
      state.workspaces[0].nodes.find(n => n.id === id)!.sessionId = sessionId
    },
    addNode: (added: NodeControlNode) => {
      state = structuredClone(state)
      state.workspaces[0].nodes.push(added)
    },
  }
}

function setup(
  nodes: NodeControlNode[],
  options: { pendingTtlMs?: number; maxPending?: number } = {},
) {
  const fixture = createStore(nodes)
  let clock = NOW.getTime()
  const log = vi.fn()
  const recorder = createAgentExitRecorder({
    getStore: async () => fixture.store,
    now: () => new Date(clock),
    log,
    ...options,
  })
  // Assign onto the fixture: spreading it would freeze its live state getters.
  return Object.assign(fixture, {
    recorder,
    log,
    advance: (ms: number) => {
      clock += ms
    },
  })
}

describe('agent exit recorder', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('records a bound exit in one write with the Worker clock', async () => {
    const f = setup([node('a', { sessionId: 's-a' })])
    f.recorder.observe({ sessionId: 's-a', exitCode: 3 })
    await f.recorder.drain()
    expect(f.writes).toHaveLength(1)
    expect(f.nodeById('a')).toMatchObject({
      status: 'failed',
      exitCode: 3,
      endedAt: NOW.toISOString(),
    })
  })

  it('keeps an exit of an unbound session pending and applies it when a commit binds it', async () => {
    const f = setup([node('a', { sessionId: null })])
    f.recorder.observe({ sessionId: 's-late', exitCode: 1 })
    await f.recorder.drain()
    expect(f.writes).toHaveLength(0)

    f.rebind('a', 's-late')
    f.recorder.reconcile(f.state)
    await f.recorder.drain()
    expect(f.writes).toHaveLength(1)
    expect(f.nodeById('a')).toMatchObject({ status: 'failed', exitCode: 1 })
  })

  it('reconcile never writes synchronously', async () => {
    const f = setup([node('a', { sessionId: null })])
    f.recorder.observe({ sessionId: 's-late', exitCode: 1 })
    await f.recorder.drain()
    f.rebind('a', 's-late')
    f.recorder.reconcile(f.state)
    expect(f.writes).toHaveLength(0)
    await f.recorder.drain()
    expect(f.writes).toHaveLength(1)
  })

  it('reconcile ignores pending sessions that no agent node holds', async () => {
    const f = setup([node('a', { sessionId: null })])
    f.recorder.observe({ sessionId: 's-late', exitCode: 1 })
    await f.recorder.drain()
    f.recorder.reconcile(f.state)
    await f.recorder.drain()
    expect(f.writes).toHaveLength(0)
  })

  it('does not record the exit of a session the node was rebound away from', async () => {
    const f = setup([node('a', { sessionId: 's-new' })])
    f.recorder.observe({ sessionId: 's-old', exitCode: 1 })
    await f.recorder.drain()
    expect(f.writes).toHaveLength(0)
    expect(f.nodeById('a')).toMatchObject({ status: 'running', exitCode: null, endedAt: null })
  })

  it.each(['exited', 'failed', 'stopped'])(
    'does not write over a node already %s',
    async status => {
      const f = setup([node('a', { sessionId: 's-a', status })])
      f.recorder.observe({ sessionId: 's-a', exitCode: 1 })
      await f.recorder.drain()
      expect(f.writes).toHaveLength(0)
      expect(f.nodeById('a').status).toBe(status)
    },
  )

  it('records a terminal exit as its run record and leaves status alone', async () => {
    const f = setup([node('t', { kind: 'terminal', sessionId: 's-t', status: null })])
    f.recorder.observe({ sessionId: 's-t', exitCode: 1 })
    await f.recorder.drain()
    expect(f.writes).toHaveLength(1)
    expect(f.nodeById('t')).toMatchObject({
      status: null,
      exitCode: 1,
      endedAt: NOW.toISOString(),
    })
  })

  it('records a stopped terminal’s exit as a stop, also when it is applied later', async () => {
    const f = setup([node('t', { kind: 'terminal', sessionId: 's-t', status: null })])
    f.recorder.observe({ sessionId: 's-t', exitCode: 0, stopped: true })
    await f.recorder.drain()
    expect(f.nodeById('t')).toMatchObject({ exitCode: null, endedAt: NOW.toISOString() })
    const late = setup([])
    late.recorder.observe({ sessionId: 's-late', exitCode: 0, stopped: true })
    await late.recorder.drain()
    late.addNode(node('t', { kind: 'terminal', sessionId: 's-late', status: null }))
    late.recorder.reconcile(late.state)
    await late.recorder.drain()
    expect(late.nodeById('t')).toMatchObject({ exitCode: null, endedAt: NOW.toISOString() })
  })

  it('records a terminal exit that happened before node.create committed its binding', async () => {
    const f = setup([])
    f.recorder.observe({ sessionId: 's-fast', exitCode: 0 })
    await f.recorder.drain()
    expect(f.writes).toHaveLength(0)
    f.addNode(node('t', { kind: 'terminal', sessionId: 's-fast', status: null }))
    f.recorder.reconcile(f.state)
    await f.recorder.drain()
    expect(f.nodeById('t')).toMatchObject({ exitCode: 0, endedAt: NOW.toISOString() })
  })

  it('does not write over a terminal whose end is already recorded', async () => {
    const f = setup([
      node('t', {
        kind: 'terminal',
        sessionId: 's-t',
        status: null,
        exitCode: 3,
        endedAt: '2026-11-29T09:00:00.000Z',
      }),
    ])
    f.recorder.observe({ sessionId: 's-t', exitCode: 0 })
    await f.recorder.drain()
    expect(f.writes).toHaveLength(0)
    expect(f.nodeById('t')).toMatchObject({ exitCode: 3 })
  })

  it('writes a duplicate exit once', async () => {
    const f = setup([node('a', { sessionId: 's-a' })])
    f.recorder.observe({ sessionId: 's-a', exitCode: 2 })
    await f.recorder.drain()
    f.advance(5_000)
    f.recorder.observe({ sessionId: 's-a', exitCode: 2 })
    await f.recorder.drain()
    expect(f.writes).toHaveLength(1)
    expect(f.nodeById('a').endedAt).toBe(NOW.toISOString())
  })

  it('coalesces exits queued together into one write', async () => {
    const f = setup(['a', 'b', 'c', 'd', 'e'].map(id => node(id, { sessionId: `s-${id}` })))
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      f.recorder.observe({ sessionId: `s-${id}`, exitCode: id === 'a' ? 0 : 1 })
    }
    await f.recorder.drain()
    expect(f.writes).toHaveLength(1)
    expect(f.nodeById('a').status).toBe('exited')
    expect(['b', 'c', 'd', 'e'].map(id => f.nodeById(id).status)).toEqual([
      'failed',
      'failed',
      'failed',
      'failed',
    ])
  })

  it('retries after one revision conflict and writes once', async () => {
    const f = setup([node('a', { sessionId: 's-a' })])
    f.failNextWrites(1)
    f.recorder.observe({ sessionId: 's-a', exitCode: 1 })
    await f.recorder.drain()
    expect(f.writes).toHaveLength(1)
    expect(f.nodeById('a').status).toBe('failed')
  })

  it('keeps the exit pending after three conflicts and records it on a later reconcile', async () => {
    const f = setup([node('a', { sessionId: 's-a' })])
    f.failNextWrites(3)
    f.recorder.observe({ sessionId: 's-a', exitCode: 1 })
    await f.recorder.drain()
    expect(f.writes).toHaveLength(0)
    expect(f.nodeById('a').status).toBe('running')

    f.recorder.reconcile(f.state)
    await f.recorder.drain()
    expect(f.writes).toHaveLength(1)
    expect(f.nodeById('a')).toMatchObject({ status: 'failed', exitCode: 1 })
  })

  it('does not write when the plan is empty', async () => {
    const f = setup([node('a', { sessionId: 's-a', status: 'exited' })])
    const before = f.revision
    f.recorder.observe({ sessionId: 's-a', exitCode: 0 })
    f.recorder.observe({ sessionId: 'unknown', exitCode: 0 })
    await f.recorder.drain()
    expect(f.revision).toBe(before)
  })

  it('records nothing after close()', async () => {
    const f = setup([node('a', { sessionId: 's-a' })])
    f.recorder.close()
    f.recorder.observe({ sessionId: 's-a', exitCode: 1 })
    await f.recorder.drain()
    expect(f.writes).toHaveLength(0)
    expect(f.nodeById('a').status).toBe('running')
  })

  it('close() drops pending entries so a later reconcile records nothing', async () => {
    const f = setup([node('a', { sessionId: null })])
    f.recorder.observe({ sessionId: 's-late', exitCode: 1 })
    await f.recorder.drain()
    f.recorder.close()
    f.rebind('a', 's-late')
    f.recorder.reconcile(f.state)
    await f.recorder.drain()
    expect(f.writes).toHaveLength(0)
  })

  it('drain() waits for the write in flight', async () => {
    const f = setup([node('a', { sessionId: 's-a' })])
    const release = f.holdWrites()
    f.recorder.observe({ sessionId: 's-a', exitCode: 1 })
    let drained = false
    const drain = f.recorder.drain().then(() => {
      drained = true
    })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(drained).toBe(false)
    release()
    await drain
    expect(drained).toBe(true)
    expect(f.nodeById('a').status).toBe('failed')
  })

  it.each([
    [1_000, false],
    [999, true],
  ])(
    'with a 1000 ms ttl, a pending exit reconciled after %i ms is recorded: %s',
    async (elapsed, recorded) => {
      const f = setup([node('a', { sessionId: null })], { pendingTtlMs: 1_000 })
      f.recorder.observe({ sessionId: 's-late', exitCode: 1 })
      await f.recorder.drain()
      f.advance(elapsed)
      f.rebind('a', 's-late')
      f.recorder.reconcile(f.state)
      await f.recorder.drain()
      expect(f.writes).toHaveLength(recorded ? 1 : 0)
    },
  )

  it('keeps 256 pending exits by default and evicts the oldest beyond that', async () => {
    const f = setup([
      node('first', { sessionId: null }),
      node('middle', { sessionId: null }),
      node('last', { sessionId: null }),
    ])
    for (let i = 0; i <= 256; i++) {
      f.recorder.observe({ sessionId: `s-${i}`, exitCode: 1 })
    }
    await f.recorder.drain()
    f.rebind('first', 's-0')
    f.rebind('middle', 's-100')
    f.rebind('last', 's-256')
    f.recorder.reconcile(f.state)
    await f.recorder.drain()
    expect(f.nodeById('first').status).toBe('running')
    expect(f.nodeById('middle').status).toBe('failed')
    expect(f.nodeById('last').status).toBe('failed')
  })

  it('re-queues a pending exit with the endedAt observed when the process ended', async () => {
    const f = setup([node('a', { sessionId: null })])
    f.recorder.observe({ sessionId: 's-late', exitCode: 1 })
    await f.recorder.drain()
    f.advance(5_000)
    f.rebind('a', 's-late')
    f.recorder.reconcile(f.state)
    await f.recorder.drain()
    expect(f.nodeById('a').endedAt).toBe(NOW.toISOString())
  })

  it('keeps an exit pending when the write throws, and records it once the store recovers', async () => {
    const f = setup([node('a', { sessionId: 's-a' })])
    let broken = true
    const recorder = createAgentExitRecorder({
      getStore: async () => {
        if (broken) {
          throw new Error('store unavailable')
        }
        return f.store
      },
      now: () => NOW,
      log: f.log,
    })
    recorder.observe({ sessionId: 's-a', exitCode: 4 })
    await recorder.drain()
    expect(f.writes).toHaveLength(0)
    broken = false
    recorder.reconcile(f.state)
    await recorder.drain()
    expect(f.nodeById('a')).toMatchObject({ status: 'failed', exitCode: 4 })
  })

  it('re-reads the state on a conflict retry and keeps the conflicting commit', async () => {
    const f = setup([node('a', { sessionId: 's-a' }), node('b')])
    f.failNextWrites(1, () => f.renameNode('b', 'renamed by another writer'))
    f.recorder.observe({ sessionId: 's-a', exitCode: 1 })
    await f.recorder.drain()
    expect(f.nodeById('a').status).toBe('failed')
    expect(f.nodeById('b').title).toBe('renamed by another writer')
  })

  it('evicts the oldest pending entry beyond the cap', async () => {
    const f = setup([node('a', { sessionId: null }), node('b', { sessionId: null })], {
      maxPending: 1,
    })
    f.recorder.observe({ sessionId: 's-first', exitCode: 1 })
    f.recorder.observe({ sessionId: 's-second', exitCode: 1 })
    await f.recorder.drain()
    f.rebind('a', 's-first')
    f.rebind('b', 's-second')
    f.recorder.reconcile(f.state)
    await f.recorder.drain()
    expect(f.nodeById('a').status).toBe('running')
    expect(f.nodeById('b').status).toBe('failed')
  })

  it('logs a failed write once per session and keeps the entry', async () => {
    const f = setup([node('a', { sessionId: 's-a' })])
    const failing = createAgentExitRecorder({
      getStore: async () => {
        throw new Error('store unavailable')
      },
      now: () => NOW,
      log: f.log,
    })
    failing.observe({ sessionId: 's-a', exitCode: 1 })
    await failing.drain()
    failing.reconcile(f.state)
    await failing.drain()
    expect(f.log).toHaveBeenCalledTimes(1)
  })

  it('treats a Worker with no persisted state as having no bound node, not as an error', async () => {
    const log = vi.fn()
    const store: NodeControlAppStateStore = {
      readAppState: async () => null,
      readAppStateRevision: async () => 0,
      writeAppState: async () => {
        throw new Error('nothing to write')
      },
    }
    const recorder = createAgentExitRecorder({
      getStore: async () => store,
      now: () => NOW,
      log,
    })
    recorder.observe({ sessionId: 'hosted-for-home', exitCode: 1 })
    await recorder.drain()
    expect(log).not.toHaveBeenCalled()
  })
})
