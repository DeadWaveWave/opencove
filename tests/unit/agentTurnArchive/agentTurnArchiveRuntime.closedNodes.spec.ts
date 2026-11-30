// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkerAgentTurnArchiveRuntime } from '../../../src/app/main/controlSurface/agentTurnArchiveRuntime'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import { InMemoryAgentTurnArchive } from '../../support/agentTurnArchive/InMemoryAgentTurnArchive'
import { endedTurn } from '../../support/agentTurnArchive/agentTurnArchiveContract'

const snapshot = (ids: string[]) => ({ workspaces: [{ id: 'w', nodes: ids.map(id => ({ id })) }] })

/** A Worker archive runtime over a fake durable store that the test can commit to. */
async function openRuntime(initial: string[]) {
  let state = snapshot(initial)
  const persistence = {
    readAppState: async () => state,
    writeAppState: async (next: typeof state) => {
      state = next
      return { ok: true }
    },
  } as unknown as PersistenceStore
  const runtime = createWorkerAgentTurnArchiveRuntime({
    enabled: true,
    userDataPath: '/profile',
    getPersistenceStore: async () => persistence,
    open: ({ membership }) => new InMemoryAgentTurnArchive({ now: () => Date.now(), membership }),
  })
  await runtime.start()
  const commit = async (ids: string[]) =>
    (await runtime.getPersistenceStore()).writeAppState(snapshot(ids) as never)
  return { runtime, commit }
}

describe('closed nodes keep their archived replies', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keeps rows when a commit removes the node, and reads them by node and by session', async () => {
    const { runtime, commit } = await openRuntime(['node'])
    runtime.port.append(endedTurn())
    await commit([])
    expect(runtime.membership('node')).toBe('absent')
    expect(runtime.port.getExact({ nodeId: 'node', turnId: 'turn' })).toMatchObject({
      status: 'found',
      record: { message: 'reply' },
    })
    expect(
      runtime.port.getExactBySession({ sessionId: 'original-session', turnId: 'turn' }),
    ).toMatchObject({ status: 'found' })
    runtime.dispose()
  })

  it('keeps the rows of a closed node through a sweep at 29 days and drops them after 30', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const { runtime, commit } = await openRuntime(['node'])
    runtime.port.append(endedTurn())
    runtime.port.append(endedTurn({ turnId: 'second' }))
    await commit([])
    const interval = 3 * 60 * 60 * 1000
    vi.setSystemTime(1_000_000 + 29 * 24 * 60 * 60 * 1000 - interval)
    await vi.advanceTimersByTimeAsync(interval) // The periodic sweep runs at day 29.
    expect(runtime.port.getExact({ nodeId: 'node', turnId: 'turn' })).toMatchObject({
      status: 'found',
    })
    vi.setSystemTime(1_000_000 + 31 * 24 * 60 * 60 * 1000 - interval)
    await vi.advanceTimersByTimeAsync(interval)
    expect(runtime.port.clearNode('node')).toEqual({ status: 'cleared', removed: 0 })
    runtime.dispose()
  })

  it('clearNode removes a closed node’s rows, and getLatest then finds nothing', async () => {
    const { runtime, commit } = await openRuntime(['node'])
    runtime.port.append(endedTurn())
    await commit([])
    expect(runtime.port.clearNode('node')).toEqual({ status: 'cleared', removed: 1 })
    expect(runtime.port.getExact({ nodeId: 'node', turnId: 'turn' })).toEqual({ status: 'absent' })
    expect(runtime.port.getLatest('node')).toEqual({ status: 'absent' })
    runtime.dispose()
  })

  it('getLatest returns the highest seq of the node, not of the archive', async () => {
    const { runtime } = await openRuntime(['node', 'other'])
    runtime.port.append(endedTurn({ turnId: 't1', message: 'first' }))
    runtime.port.append(endedTurn({ turnId: 't2', message: 'second' }))
    runtime.port.append(endedTurn({ nodeId: 'other', turnId: 't3' }))
    expect(runtime.port.getLatest('node')).toMatchObject({
      status: 'found',
      record: { turnId: 't2', message: 'second' },
    })
    expect(runtime.port.getLatest('never')).toEqual({ status: 'absent' })
    runtime.dispose()
  })

  it('fails closed while membership is unknown', async () => {
    const archive = new InMemoryAgentTurnArchive({ membership: () => 'unknown' })
    archive.append(endedTurn())
    expect(archive.getLatest('node')).toEqual({ status: 'unavailable' })
    const runtime = createWorkerAgentTurnArchiveRuntime({
      enabled: true,
      userDataPath: '/profile',
      getPersistenceStore: async () => ({ readAppState: async () => 'invalid' }) as never,
      open: () => archive,
    })
    await runtime.start()
    expect(runtime.port.getLatest('node')).toEqual({ status: 'unavailable' })
    runtime.dispose()
  })

  it('has no revocation path: removal is not an archive operation', async () => {
    const { runtime } = await openRuntime(['node'])
    expect(runtime.port).not.toHaveProperty('revokeNodes')
    expect(new InMemoryAgentTurnArchive()).not.toHaveProperty('revokeNodes')
    runtime.dispose()
  })
})
