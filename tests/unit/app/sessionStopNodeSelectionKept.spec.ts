// @vitest-environment node
/**
 * session.stopNode kills only a node that still is what the caller selected it as: the kind, the
 * Space (null: the root canvas), the state and the title, read on the snapshot the stop acts on.
 * A node another writer renamed or moved since the listing is refused and nothing is killed.
 */
import { describe, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerSessionInputHandlers } from '../../../src/app/main/controlSurface/handlers/sessionInputHandlers'
import { normalizePersistedAppState } from '../../../src/platform/persistence/sqlite/normalize'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'

function world(node: { title: string; spaceId: string | null }) {
  const state = normalizePersistedAppState({
    workspaces: [
      {
        id: 'workspace',
        name: 'Workspace',
        path: '/repo',
        nodes: [{ id: 'T', kind: 'terminal', title: node.title, sessionId: 'S' }],
        spaces: [
          {
            id: 'build',
            name: 'Build',
            directoryPath: '/repo',
            nodeIds: node.spaceId === 'build' ? ['T'] : [],
            rect: null,
          },
          {
            id: 'review',
            name: 'Review',
            directoryPath: '/repo',
            nodeIds: node.spaceId === 'review' ? ['T'] : [],
            rect: null,
          },
        ],
      },
    ],
  })!
  const store = {
    readAppState: async () => structuredClone(state),
  } as unknown as PersistenceStore
  const kill = vi.fn()
  const hub = {
    noteStopRequested: vi.fn(),
    clearStopRequested: vi.fn(),
    observeSessionProcess: () => ({ status: 'running' }),
  }
  const control = createControlSurface()
  registerSessionInputHandlers(control, {
    getPersistenceStore: async () => store,
    ptyRuntime: { kill },
    ptyStreamHub: hub,
    terminalRuns: {
      observe: () => ({ session: { status: 'running', exitCode: null }, command: null }),
    },
  } as never)
  const stop = (extra: Record<string, unknown>) =>
    control.invoke(
      { now: () => new Date() },
      {
        kind: 'command',
        id: 'session.stopNode',
        payload: { nodeId: 'T', sessionId: 'S', ...extra },
      },
    )
  return { stop, kill }
}

const selected = {
  expectedKinds: ['terminal'],
  expectedState: 'running',
  expectedTitles: ['Dev server'],
  expectedSpaceIds: ['build'],
}

describe('session.stopNode with what the caller selected', () => {
  it('stops a terminal that still matches', async () => {
    const w = world({ title: 'dev SERVER', spaceId: 'build' })
    expect(await w.stop(selected)).toMatchObject({ ok: true, value: { stopped: true } })
    expect(w.kill).toHaveBeenCalledWith('S')
  })

  it('stops without expectations as before', async () => {
    const w = world({ title: 'Renamed', spaceId: 'review' })
    expect(await w.stop({})).toMatchObject({ ok: true })
    expect(w.kill).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['renamed', { title: 'Renamed', spaceId: 'build' }, 'unexpected_title'],
    ['moved to another Space', { title: 'Dev server', spaceId: 'review' }, 'unexpected_space'],
    ['moved to the root canvas', { title: 'Dev server', spaceId: null }, 'unexpected_space'],
  ])('a terminal %s after the listing is not stopped', async (_, node, reason) => {
    const w = world(node)
    const result = await w.stop(selected)
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'node.unsupported_operation', details: { reason, nodeId: 'T' } },
    })
    expect(w.kill).not.toHaveBeenCalled()
  })

  it('refuses a preview the same way, so --dry-run shows the kept terminal', async () => {
    const w = world({ title: 'Renamed', spaceId: 'build' })
    expect(await w.stop({ ...selected, dryRun: true })).toMatchObject({
      ok: false,
      error: { details: { reason: 'unexpected_title' } },
    })
  })

  it('refuses a terminal of another kind than selected', async () => {
    const w = world({ title: 'Dev server', spaceId: 'build' })
    expect(await w.stop({ expectedKinds: ['agent'] })).toMatchObject({
      ok: false,
      error: { details: { reason: 'unexpected_kind' } },
    })
    expect(w.kill).not.toHaveBeenCalled()
  })
})
