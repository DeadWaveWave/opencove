import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTerminalRecoveryCommitObserver } from '../../../src/app/main/controlSurface/terminalRecovery/terminalRecoveryCommitObserver'
import type { NormalizedPersistedAppState } from '../../../src/platform/persistence/sqlite/normalize'
import type { TerminalRecoveryBindingCandidate } from '../../../src/contexts/terminal/application/recovery/TerminalRecoveryBindingCoordinator'

type TestNode = { id: string; kind: string; sessionId: string | null; endpointId?: string }

function state(nodes: TestNode[]): NormalizedPersistedAppState {
  return {
    workspaces: [
      {
        id: 'workspace-1',
        spaces: [],
        nodes: nodes.map(node => ({
          id: node.id,
          kind: node.kind,
          sessionId: node.sessionId,
          workerBinding: node.endpointId ? { endpointId: node.endpointId } : null,
        })),
      },
    ],
  } as never
}

const terminal = (id: string, sessionId: string | null, endpointId?: string): TestNode => ({
  id,
  kind: 'terminal',
  sessionId,
  endpointId,
})

function createHarness() {
  /** sessionId -> running | exited. A missing entry is a session the hub does not hold. */
  const sessions = new Map<string, 'running' | 'exited'>()
  const unavailable = new Set<string>()
  let available = true
  let resolveGate: Promise<void> | null = null
  const reconcile = vi.fn(
    async (
      _candidates: TerminalRecoveryBindingCandidate[],
      _options: { preserveNodeIds: string[] },
    ) => undefined,
  )
  const observer = createTerminalRecoveryCommitObserver({
    isAvailable: async () => available,
    hasSession: id => sessions.has(id),
    isSessionActive: id => sessions.get(id) === 'running',
    resolve: async nodes => {
      await resolveGate
      return {
        candidates: nodes
          .filter(node => !unavailable.has(node.nodeId))
          .map(node => ({
            nodeId: node.nodeId,
            sessionId: node.sessionId,
            route: { kind: 'local' as const, workerInstanceId: 'worker' },
            ...(node.exited ? { final: true as const } : {}),
          })),
        unavailableNodeIds: nodes.filter(node => unavailable.has(node.nodeId)).map(n => n.nodeId),
      }
    },
    reconcile,
    retryInitialMs: 1_000,
    retryMaxMs: 4_000,
  })
  return {
    observer,
    reconcile,
    sessions,
    unavailable,
    gateResolve: (gate: Promise<void> | null) => {
      resolveGate = gate
    },
    setAvailable: (value: boolean) => {
      available = value
    },
    commit: async (next: NormalizedPersistedAppState) => {
      observer.observe(next)
      await observer.settled()
    },
    lastCandidates: () => reconcile.mock.calls.at(-1)?.[0].map(c => c.nodeId) ?? null,
    lastPreserved: () => reconcile.mock.calls.at(-1)?.[1].preserveNodeIds ?? null,
  }
}

describe('terminal recovery commit observer (#919)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reconciles a plain terminal bound to a live session on a commit from any writer', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')

    await h.commit(state([terminal('n1', 's1')]))

    expect(h.reconcile).toHaveBeenCalledTimes(1)
    expect(h.lastCandidates()).toEqual(['n1'])
  })

  it('ignores agent nodes, blank session ids and sessions the hub does not hold', async () => {
    const h = createHarness()
    h.sessions.set('agent-session', 'running')
    h.sessions.set('s1', 'running')

    await h.commit(
      state([
        { id: 'agent', kind: 'agent', sessionId: 'agent-session' },
        terminal('blank', ' '),
        terminal('unknown', 'not-in-hub'),
        terminal('n1', 's1'),
      ]),
    )

    expect(h.lastCandidates()).toEqual(['n1'])
  })

  it('A1: the startup observation reconciles nothing when nothing is bound', async () => {
    const h = createHarness()

    await h.commit(state([terminal('n1', 'old-session')]))

    expect(h.reconcile).not.toHaveBeenCalled()
  })

  it('A1: waits for recovery resources and treats the startup state like any other', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')
    h.setAvailable(false)

    await h.commit(state([terminal('n1', 's1')]))
    expect(h.reconcile).not.toHaveBeenCalled()

    h.setAvailable(true)
    await h.commit(state([terminal('n1', 's1')]))
    expect(h.reconcile).toHaveBeenCalledTimes(1)
  })

  it('skips a commit that leaves the bound set unchanged, and runs when it changes', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')
    h.sessions.set('s2', 'running')

    await h.commit(state([terminal('n1', 's1')]))
    await h.commit(state([terminal('n1', 's1')]))
    expect(h.reconcile).toHaveBeenCalledTimes(1)

    await h.commit(state([terminal('n1', 's2')]))
    expect(h.reconcile).toHaveBeenCalledTimes(2)

    await h.commit(state([]))
    expect(h.reconcile).toHaveBeenCalledTimes(3)
    expect(h.lastCandidates()).toEqual([])
  })

  it('A3: a route change without a session change is not skipped', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')

    await h.commit(state([terminal('n1', 's1', 'local')]))
    await h.commit(state([terminal('n1', 's1', 'endpoint-2')]))

    expect(h.reconcile).toHaveBeenCalledTimes(2)
  })

  it('collapses a burst of commits to the latest state', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')
    h.sessions.set('s2', 'running')

    h.observer.observe(state([terminal('n1', 's1')]))
    h.observer.observe(state([terminal('n1', 's2')]))
    await h.observer.settled()

    expect(h.reconcile).toHaveBeenCalledTimes(1)
    expect(h.reconcile.mock.calls[0]?.[0][0]?.sessionId).toBe('s2')
  })

  it('T4: a run scheduled from a state that still had the node never binds it once a later state removed it', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')
    h.sessions.set('s2', 'running')
    await h.commit(state([terminal('n2', 's2')]))

    h.observer.observe(state([terminal('n2', 's2'), terminal('n1', 's1')]))
    h.observer.observe(state([terminal('n2', 's2')]))
    await h.observer.settled()

    expect(
      h.reconcile.mock.calls.some(([candidates]) => candidates.some(c => c.nodeId === 'n1')),
    ).toBe(false)
  })

  it('reconciles an exited session as a final candidate', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'exited')

    await h.commit(state([terminal('n1', 's1')]))

    expect(h.reconcile.mock.calls[0]?.[0]).toMatchObject([{ nodeId: 'n1', final: true }])
  })

  it('retries from the last state with a doubling backoff while a running route is unavailable', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')
    h.unavailable.add('n1')

    await h.commit(state([terminal('n1', 's1')]))
    expect(h.lastPreserved()).toEqual(['n1'])
    expect(h.reconcile).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1_000)
    await h.observer.settled()
    expect(h.reconcile).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1_999)
    expect(h.reconcile).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    await h.observer.settled()
    expect(h.reconcile).toHaveBeenCalledTimes(3)

    h.unavailable.clear()
    await vi.advanceTimersByTimeAsync(4_000)
    await h.observer.settled()
    expect(h.reconcile).toHaveBeenCalledTimes(4)
    expect(h.lastCandidates()).toEqual(['n1'])

    // Resolved: no more retries, and the same state is now skipped.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(h.reconcile).toHaveBeenCalledTimes(4)
  })

  it('does not retry an exited session whose route is unavailable', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'exited')
    h.unavailable.add('n1')

    await h.commit(state([terminal('n1', 's1')]))
    await vi.advanceTimersByTimeAsync(60_000)

    expect(h.reconcile).toHaveBeenCalledTimes(1)
  })

  it('does not record the fingerprint when reconciliation fails, so the next commit retries', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')
    h.reconcile.mockRejectedValueOnce(new Error('sqlite busy'))

    await h.commit(state([terminal('n1', 's1')]))
    await h.commit(state([terminal('n1', 's1')]))

    expect(h.reconcile).toHaveBeenCalledTimes(2)
  })

  it('caps the retry backoff at retryMaxMs', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')
    h.unavailable.add('n1')
    await h.commit(state([terminal('n1', 's1')]))

    // 1s, 2s, 4s (the cap), then 4s again.
    for (const wait of [1_000, 2_000, 4_000, 4_000]) {
      await vi.advanceTimersByTimeAsync(wait - 1)
      const before = h.reconcile.mock.calls.length
      await vi.advanceTimersByTimeAsync(1)
      await h.observer.settled()
      expect(h.reconcile.mock.calls.length).toBe(before + 1)
    }
  })

  it('dispose cancels a pending retry', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')
    h.unavailable.add('n1')
    await h.commit(state([terminal('n1', 's1')]))

    h.observer.dispose()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(h.reconcile).toHaveBeenCalledTimes(1)
  })

  it('a new commit cancels a pending retry', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')
    h.unavailable.add('n1')
    await h.commit(state([terminal('n1', 's1')]))

    h.unavailable.clear()
    await h.commit(state([terminal('n1', 's1')]))
    expect(h.reconcile).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(h.reconcile).toHaveBeenCalledTimes(2)
  })

  it('freeze cancels retries and ignores later states, but lets a scheduled run finish', async () => {
    const h = createHarness()
    h.sessions.set('s1', 'running')
    h.unavailable.add('n1')
    await h.commit(state([terminal('n1', 's1')]))
    h.observer.freeze()
    await vi.advanceTimersByTimeAsync(60_000)
    h.observer.observe(state([]))
    await h.observer.settled()

    expect(h.reconcile).toHaveBeenCalledTimes(1)

    const queued = createHarness()
    queued.sessions.set('s1', 'running')
    queued.observer.observe(state([terminal('n1', 's1')]))
    queued.observer.freeze()
    await queued.observer.settled()
    expect(queued.reconcile).toHaveBeenCalledTimes(1)
  })

  describe('restore guard and A2', () => {
    it('keeps a node inside an in-flight restore out of the candidates and preserves it', async () => {
      const h = createHarness()
      h.sessions.set('s1', 'running')
      h.sessions.set('s2', 'running')
      h.observer.beginRestore('n1', 's1')

      await h.commit(state([terminal('n1', 's1'), terminal('n2', 's2')]))

      expect(h.lastCandidates()).toEqual(['n2'])
      expect(h.lastPreserved()).toEqual(['n1'])
    })

    it('A2: a state that predates the restore keeps the restored binding', async () => {
      const h = createHarness()
      h.sessions.set('s1', 'running')
      h.observer.beginRestore('n1', 's1')
      h.observer.endRestore('n1', 'restored')

      await h.commit(state([terminal('n1', null)]))

      expect(h.lastCandidates()).toEqual([])
      expect(h.lastPreserved()).toEqual(['n1'])
    })

    it('A2: the binding is released once a committed state names the session', async () => {
      const h = createHarness()
      h.sessions.set('s1', 'running')
      h.observer.beginRestore('n1', 's1')
      h.observer.endRestore('n1', 'restored')
      await h.commit(state([terminal('n1', null)]))

      await h.commit(state([terminal('n1', 's1')]))
      expect(h.lastCandidates()).toEqual(['n1'])
      expect(h.lastPreserved()).toEqual([])

      // Released: a later state that no longer names it retires it as usual.
      await h.commit(state([terminal('n1', null)]))
      expect(h.lastCandidates()).toEqual([])
      expect(h.lastPreserved()).toEqual([])
    })

    it('A2: the binding is released once a committed state removes the node', async () => {
      const h = createHarness()
      h.sessions.set('s1', 'running')
      h.observer.beginRestore('n1', 's1')
      h.observer.endRestore('n1', 'restored')

      await h.commit(state([]))

      expect(h.lastCandidates()).toEqual([])
      expect(h.lastPreserved()).toEqual([])
    })

    it('releases the hold when the restored session leaves the hub, or the restore aborts', async () => {
      const h = createHarness()
      h.sessions.set('s1', 'running')
      h.observer.beginRestore('n1', 's1')
      h.observer.endRestore('n1', 'restored')
      h.sessions.delete('s1')
      await h.commit(state([terminal('n1', null)]))
      expect(h.lastPreserved()).toEqual([])

      h.sessions.set('s2', 'running')
      h.observer.beginRestore('n2', 's2')
      h.observer.endRestore('n2', 'aborted')
      await h.commit(state([terminal('n2', null)]))
      expect(h.lastPreserved()).toEqual([])
    })

    it('B2: a restore that begins while a run awaits route resolution is not retired by it', async () => {
      const h = createHarness()
      h.sessions.set('s2', 'running')
      let release: () => void = () => undefined
      h.gateResolve(new Promise<void>(resolve => (release = resolve)))

      h.observer.observe(state([terminal('n1', null), terminal('n2', 's2')]))
      await vi.advanceTimersByTimeAsync(0)
      h.observer.beginRestore('n1', 's1')
      release()
      await h.observer.settled()

      expect(h.reconcile.mock.calls[0]?.[1].preserveNodeIds).toEqual(['n1'])
    })

    it('B3: a state naming a different session releases a restored hold', async () => {
      const h = createHarness()
      h.sessions.set('s1', 'running')
      h.sessions.set('t1', 'running')
      h.observer.beginRestore('n1', 's1')
      h.observer.endRestore('n1', 'restored')

      await h.commit(state([terminal('n1', 't1')]))

      expect(h.lastCandidates()).toEqual(['n1'])
      expect(h.lastPreserved()).toEqual([])
    })
  })
})
