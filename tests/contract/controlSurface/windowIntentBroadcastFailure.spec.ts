// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { fixture } from '../../unit/contexts/nodeControlTask.fixture'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerAgentReloadHandlers } from '../../../src/app/main/controlSurface/handlers/agentReloadHandlers'
import { registerWebsiteLiveViewIntents } from '../../../src/app/main/controlSurface/handlers/websiteLiveViewIntents'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import type { SyncEventPayload } from '../../../src/shared/contracts/dto'

/**
 * A window request takes one of the caller's few pending slots until it settles. A broadcast that
 * throws never settles it, so the request is released there: four failed broadcasts never leave
 * a caller unable to ask again.
 */
function failingBroadcast(failures: number) {
  let calls = 0
  return vi.fn((_payload: SyncEventPayload) => {
    calls += 1
    if (calls <= failures) {
      throw new Error('sync clients unavailable')
    }
    // No window is connected: the request settles at once.
    return 0
  })
}

describe('a broadcast that throws releases its window request', () => {
  it('website live view: a fifth request after four failed broadcasts is sent', async () => {
    const publishSyncEvent = failingBroadcast(4)
    const { dispatch } = registerWebsiteLiveViewIntents(createControlSurface(), {
      publishSyncEvent,
      websiteLiveViewWindows: { answerMs: 20, outcomeMs: 20 },
    })
    const intent = { nodeId: 'website-1', action: 'reload' } as Parameters<typeof dispatch>[0]
    for (let attempt = 0; attempt < 4; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop -- One failed broadcast after another.
      await expect(dispatch(intent, 'grant:caller-1')).rejects.toThrow('sync clients unavailable')
    }
    await expect(dispatch(intent, 'grant:caller-1')).resolves.toBeDefined()
    expect(publishSyncEvent).toHaveBeenCalledTimes(5)
  })

  it('agent reload: the next request for the node is broadcast again, not joined to a dead one', async () => {
    const f = fixture()
    f.advance(s => {
      s.workspaces[0].nodes.push({
        ...structuredClone(s.workspaces[0].nodes[0]),
        id: 'child',
        kind: 'agent',
        sessionId: 'child-session',
        agent: { taskId: null },
      })
      s.workspaces[0].spaces[0].nodeIds.push('child')
    })
    const publishSyncEvent = failingBroadcast(4)
    const surface = createControlSurface()
    registerAgentReloadHandlers(surface, {
      getPersistenceStore: async () => f.store as unknown as PersistenceStore,
      publishSyncEvent,
      claimWindowMs: 20,
    })
    const ctx = createControlSurfaceHttpServerContext({
      enableWebShell: false,
      ptyProtocolVersion: 1,
      replayWindowMaxBytes: 10,
    })
    const reload = () =>
      surface.invoke(ctx, {
        kind: 'command',
        id: 'agent.reload',
        payload: { nodeId: 'child' },
      })
    for (let attempt = 0; attempt < 4; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop -- One failed broadcast after another.
      expect(await reload()).toMatchObject({ ok: false })
    }
    const fifth = await reload()
    expect(publishSyncEvent).toHaveBeenCalledTimes(5)
    expect(fifth).toMatchObject({ value: { nodeId: 'child' } })
  })
})
