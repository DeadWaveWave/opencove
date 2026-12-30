// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { ownerFixture } from './agentWaitOwners.helpers'
import type { WaitUntil } from '../../../src/app/cli/core/agentWait'

afterEach(() => vi.useRealTimers())

it.each(
  [false, true].flatMap(staleBindings =>
    ['idle', 'exited', 'exact'].map(mode => ({ staleBindings, mode })),
  ),
)(
  'uses the exited replacement while the displaced session is still live (staleBindings=$staleBindings, mode=$mode)',
  async ({ staleBindings, mode }) => {
    const f = ownerFixture(staleBindings)
    f.observe('working', 'start')
    f.observe('idle', 'completed')
    f.register('r')
    f.observeSession('r', 'working', 'start')
    f.observeSession('r', 'exited')
    try {
      const pending = f.wait(
        ['n'],
        mode === 'exact' ? 't2' : undefined,
        false,
        mode === 'exited' ? 'exited' : 'idle',
        250,
      )
      if (mode === 'idle') {
        await expect(pending).rejects.toMatchObject({
          exitCode: 11,
          details: {
            targets: [
              expect.objectContaining({ sessionId: 'r', state: 'exited', status: 'exited' }),
            ],
          },
        })
      } else {
        expect(await pending).toMatchObject(
          mode === 'exact'
            ? { sessionId: 'r', turnId: 't2', outcome: 'unknown', state: 'exited' }
            : { agents: [{ sessionId: 'r', state: 'exited' }] },
        )
      }
      expect(f.query.mock.calls.filter(([id]) => id === 'agent.get')).toHaveLength(1)
    } finally {
      f.controller.abort()
      f.registry.dispose()
    }
  },
)
it.each(
  [false, true].flatMap(staleBindings =>
    ['idle', 'waiting', 'exited', 'turn-end', 'exact'].map(mode => ({ staleBindings, mode })),
  ),
)(
  'bounds owner queries while a displaced session emits continuously (staleBindings=$staleBindings, mode=$mode)',
  async ({ staleBindings, mode }) => {
    // A loaded event loop need not deliver six 1 ms ticks before the 30 ms completion.
    // Advance traffic, query latency and completion together, yielding to stream promises.
    vi.useFakeTimers()
    vi.setTimerTickMode('nextTimerAsync')
    const f = ownerFixture(staleBindings)
    f.observe('working', 'start')
    f.observe('idle', 'completed')
    f.register('r')
    f.observeSession('r', 'working', 'start')
    const original = f.query.getMockImplementation()!
    f.query.mockImplementation(async (id, payload) => {
      await new Promise(resolve => setTimeout(resolve, 3))
      return original(id, payload)
    })
    let traffic = 0
    // The replacement completes after a fixed number of displaced emissions, not after a fixed time:
    // a loaded runner fires a 1 ms interval far less often, and the bound is about the traffic.
    const COMPLETE_AFTER_EMISSIONS = 12
    const timer = setInterval(() => {
      f.observe(++traffic % 2 ? 'working' : 'waiting')
      if (traffic === COMPLETE_AFTER_EMISSIONS) {
        f.observeSession(
          'r',
          mode === 'waiting' ? 'waiting' : mode === 'exited' ? 'exited' : 'idle',
          mode === 'waiting' || mode === 'exited' ? undefined : 'completed',
        )
      }
    }, 1)
    try {
      const pending = f.wait(
        ['n'],
        mode === 'exact' ? 't2' : undefined,
        false,
        mode === 'exact' ? 'idle' : (mode as WaitUntil),
        300,
      )
      expect(await pending).toMatchObject(
        mode === 'exact'
          ? { sessionId: 'r', turnId: 't2', outcome: 'completed' }
          : { agents: [{ sessionId: 'r', state: mode === 'turn-end' ? 'idle' : mode }] },
      )
      const gets = f.query.mock.calls.filter(([id]) => id === 'agent.get').length
      expect(gets).toBeGreaterThanOrEqual(1)
      expect(gets).toBeLessThanOrEqual(2)
      expect(traffic).toBeGreaterThanOrEqual(COMPLETE_AFTER_EMISSIONS)
      expect(f.query.mock.calls.filter(([id]) => id === 'agent.list').length).toBeLessThanOrEqual(4)
    } finally {
      clearInterval(timer)
      f.controller.abort()
      f.registry.dispose()
    }
  },
)

it('can select a previously ignored session again after the current owner publishes null', async () => {
  const f = ownerFixture(true)
  f.observe('working', 'start')
  f.observe('idle', 'completed')
  f.register('r')
  f.observeSession('r', 'working', 'start')
  const pending = f.wait()
  try {
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalled())
    f.observe('working')
    await vi.waitFor(() =>
      expect(f.query.mock.calls.filter(([id]) => id === 'agent.get')).toHaveLength(2),
    )
    f.registry.bind('s', { nodeId: 'n' })
    f.observe('idle', 'completed')
    expect((await pending).agents[0]).toMatchObject({ sessionId: 's', nodeId: 'n', state: 'idle' })
    expect(f.query.mock.calls.filter(([id]) => id === 'agent.get')).toHaveLength(3)
  } finally {
    f.controller.abort()
    await pending.catch(() => {})
    f.registry.dispose()
  }
})
