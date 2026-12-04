import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTerminalGeometryRecorder } from '../../../src/app/main/controlSurface/terminalGeometryRecorder'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
  NodeControlNode,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { createAppErrorDescriptor } from '../../../src/shared/errors/appError'

function node(id: string, overrides: Partial<NodeControlNode> = {}): NodeControlNode {
  return {
    id,
    sessionId: null,
    title: id,
    position: { x: 0, y: 0 },
    width: 400,
    height: 300,
    kind: 'terminal',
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
  let failReads: Error | null = null
  let hold: Promise<void> | null = null
  const writes: NodeControlAppState[] = []
  const store: NodeControlAppStateStore = {
    readAppState: async () => {
      if (failReads) {
        throw failReads
      }
      return structuredClone(state)
    },
    readAppStateRevision: async () => revision,
    writeAppState: async (next, options) => {
      if (hold) {
        await hold
      }
      if (conflicts > 0) {
        conflicts -= 1
        onConflict?.()
        revision += 1
      }
      if (options?.expectedRevision !== revision) {
        return {
          ok: false,
          reason: 'unknown',
          error: createAppErrorDescriptor('persistence.invalid_state', {
            debugMessage: 'App state revision conflict (test)',
          }),
        }
      }
      state = structuredClone(next)
      revision += 1
      writes.push(structuredClone(state))
      return { ok: true, level: 'full', bytes: 1, revision }
    },
  }
  const nodes_ = () => state.workspaces[0].nodes
  return {
    store,
    writes,
    geometry: (id: string) => nodes_().find(n => n.id === id)!.terminalGeometry,
    conflictOnce: (mutate: () => void) => {
      conflicts = 1
      onConflict = mutate
    },
    conflictTimes: (count: number) => {
      conflicts = count
      onConflict = null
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
    rename: (id: string, title: string) => {
      state = structuredClone(state)
      state.workspaces[0].nodes.find(n => n.id === id)!.title = title
    },
    bind: (id: string, sessionId: string) => {
      state = structuredClone(state)
      state.workspaces[0].nodes.find(n => n.id === id)!.sessionId = sessionId
    },
    boundState: () => structuredClone(state),
    failReads: (error: Error | null) => {
      failReads = error
    },
  }
}

function setup(
  nodes: NodeControlNode[],
  options: {
    trailingMs?: number
    maxWaitMs?: number
    pendingTtlMs?: number
    maxFailedDrains?: number
  } = {},
) {
  const fixture = createStore(nodes)
  const log = vi.fn()
  const recorder = createTerminalGeometryRecorder({
    getStore: async () => fixture.store,
    now: () => new Date(Date.now()),
    log,
    ...options,
  })
  return { ...fixture, recorder, log }
}

const settle = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('terminalGeometryRecorder', () => {
  it('writes the latest value of every dirty session in one CAS write after the trailing delay', async () => {
    const t = setup([node('a', { sessionId: 's-a' }), node('b', { sessionId: 's-b' })])

    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    t.recorder.observe({ sessionId: 's-a', cols: 110, rows: 32 })
    t.recorder.observe({ sessionId: 's-b', cols: 90, rows: 20 })
    await settle(399)
    expect(t.writes).toHaveLength(0)
    await settle(1)

    expect(t.writes).toHaveLength(1)
    expect(t.geometry('a')).toEqual({ cols: 110, rows: 32 })
    expect(t.geometry('b')).toEqual({ cols: 90, rows: 20 })
  })

  it('restarts the quiet period on every commit but never waits past the cap from the first', async () => {
    const t = setup([node('a', { sessionId: 's-a' })])

    for (let i = 0; i < 3; i += 1) {
      t.recorder.observe({ sessionId: 's-a', cols: 100 + i, rows: 30 })
      await settle(300)
    }
    expect(t.writes).toHaveLength(0)
    t.recorder.observe({ sessionId: 's-a', cols: 140, rows: 30 })
    await settle(100)

    expect(t.writes).toHaveLength(1)
    expect(t.geometry('a')).toEqual({ cols: 140, rows: 30 })
  })

  it('uses injectable delays', async () => {
    const t = setup([node('a', { sessionId: 's-a' })], { trailingMs: 50, maxWaitMs: 80 })
    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(50)
    expect(t.writes).toHaveLength(1)
  })

  it('writes nothing for a value the node already has', async () => {
    const t = setup([node('a', { sessionId: 's-a', terminalGeometry: { cols: 100, rows: 30 } })])
    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(500)
    expect(t.writes).toHaveLength(0)
  })

  it('re-reads and retries when another writer committed first, keeping that writer change', async () => {
    const t = setup([node('a', { sessionId: 's-a' })])
    t.conflictOnce(() => t.rename('a', 'renamed by a client'))

    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(400)

    expect(t.writes).toHaveLength(1)
    expect(t.geometry('a')).toEqual({ cols: 100, rows: 30 })
    expect(t.writes[0].workspaces[0].nodes[0].title).toBe('renamed by a client')
  })

  it('keeps a geometry observed before its node is bound and writes it once a commit binds it', async () => {
    const t = setup([node('a')])

    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(400)
    expect(t.writes).toHaveLength(0)

    t.bind('a', 's-a')
    t.recorder.reconcile(t.boundState())
    await settle(400)

    expect(t.geometry('a')).toEqual({ cols: 100, rows: 30 })
  })

  it('drops an unbound geometry when its session exits', async () => {
    const t = setup([node('a')])
    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(400)

    t.recorder.onExit('s-a')
    t.bind('a', 's-a')
    t.recorder.reconcile(t.boundState())
    await settle(1_000)

    expect(t.writes).toHaveLength(0)
  })

  it('drops an unbound geometry after its TTL', async () => {
    const t = setup([node('a')], { pendingTtlMs: 5_000 })
    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(400)

    await settle(5_000)
    t.bind('a', 's-a')
    t.recorder.reconcile(t.boundState())
    await settle(1_000)

    expect(t.writes).toHaveLength(0)
  })

  it('still records a bound dirty geometry when the session exits inside the quiet period', async () => {
    const t = setup([node('a', { sessionId: 's-a' })])

    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    t.recorder.onExit('s-a')
    await settle(400)

    expect(t.geometry('a')).toEqual({ cols: 100, rows: 30 })
  })

  it('flush writes what is dirty at once, without waiting for the timer', async () => {
    const t = setup([node('a', { sessionId: 's-a' })])

    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await t.recorder.flush()

    expect(t.geometry('a')).toEqual({ cols: 100, rows: 30 })
    await settle(5_000)
    expect(t.writes).toHaveLength(1)
  })

  it('never throws into the caller and reports a failing store once, however often it retries', async () => {
    const t = setup([node('a', { sessionId: 's-a' })])
    t.failReads(new Error('disk gone'))

    expect(() => t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })).not.toThrow()
    await settle(400)
    await settle(400)
    expect(t.log).toHaveBeenCalledTimes(1)
    expect(t.log.mock.calls[0][0]).toContain('disk gone')
  })

  it('retries a failed bound entry on the trailing timer without waiting for another commit', async () => {
    const t = setup([node('a', { sessionId: 's-a' })])
    t.failReads(new Error('disk gone'))
    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(400)
    expect(t.writes).toHaveLength(0)

    t.failReads(null)
    await settle(400)

    expect(t.geometry('a')).toEqual({ cols: 100, rows: 30 })
  })

  it('retries an entry whose conflict retries were exhausted, on the timer', async () => {
    const t = setup([node('a', { sessionId: 's-a' })])
    t.conflictTimes(3)
    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(400)
    expect(t.writes).toHaveLength(0)

    await settle(400)

    expect(t.geometry('a')).toEqual({ cols: 100, rows: 30 })
  })

  it('gives up retrying after a bounded number of failed drains and waits for the next committed state', async () => {
    const t = setup([node('a', { sessionId: 's-a' })], { maxFailedDrains: 2 })
    t.failReads(new Error('disk gone'))
    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(400)
    await settle(400)
    await settle(400)
    expect(vi.getTimerCount()).toBe(0)

    t.failReads(null)
    await settle(5_000)
    expect(t.writes).toHaveLength(0)
    t.recorder.reconcile(t.boundState())
    await settle(400)

    expect(t.geometry('a')).toEqual({ cols: 100, rows: 30 })
  })

  it('flush also writes a retained entry whose node got bound without a reconcile', async () => {
    const t = setup([node('a')])
    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(400)

    t.bind('a', 's-a')
    await t.recorder.flush()

    expect(t.geometry('a')).toEqual({ cols: 100, rows: 30 })
  })

  it('flush also writes a bound entry whose earlier write failed', async () => {
    const t = setup([node('a', { sessionId: 's-a' })])
    t.failReads(new Error('disk gone'))
    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(400)

    t.failReads(null)
    await t.recorder.flush()

    expect(t.geometry('a')).toEqual({ cols: 100, rows: 30 })
  })

  it('does not retain an unbound entry whose session exits while its batch is in flight', async () => {
    const t = setup([node('a')])
    const release = t.holdWrites()
    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    await settle(400)

    t.recorder.onExit('s-a')
    release()
    await settle(0)
    t.bind('a', 's-a')
    t.recorder.reconcile(t.boundState())
    await settle(1_000)

    expect(t.writes).toHaveLength(0)
  })

  it('ignores a blank session id', async () => {
    const t = setup([node('a', { sessionId: ' ' }), node('b', { sessionId: '' })])
    t.recorder.observe({ sessionId: '', cols: 100, rows: 30 })
    t.recorder.observe({ sessionId: '  ', cols: 100, rows: 30 })
    await settle(1_000)
    expect(t.writes).toHaveLength(0)
  })

  it('ignores observations and clears its timers once closed', async () => {
    const t = setup([node('a', { sessionId: 's-a' })])
    t.recorder.observe({ sessionId: 's-a', cols: 100, rows: 30 })
    t.recorder.close()
    t.recorder.observe({ sessionId: 's-a', cols: 120, rows: 40 })
    await settle(2_000)

    expect(t.writes).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
