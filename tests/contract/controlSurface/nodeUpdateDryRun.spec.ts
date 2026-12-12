// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { concurrentNote } from '../../unit/contexts/nodeControlNear.helpers'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

/** node.update dryRun: plan, run the layout guard, report, write nothing. */
async function setup() {
  const store = createInMemoryPersistenceStore()
  const surface = createControlSurface()
  const initial = createMinimalState('/repo', 'project', 'space') as NodeControlAppState
  const w = initial.workspaces[0]
  w.nodes = [
    { ...concurrentNote('note-node'), position: { x: 24, y: 24 }, width: 300, height: 200 },
  ]
  w.spaces[0] = {
    ...w.spaces[0],
    nodeIds: ['note-node'],
    rect: { x: 0, y: 0, width: 348, height: 248 },
  }
  w.spaces.push({
    ...w.spaces[0],
    id: 'right',
    name: 'Right',
    nodeIds: [],
    rect: { x: 600, y: 0, width: 300, height: 300 },
  })
  await store.writeAppState(initial)
  const before = structuredClone(await store.readAppState())
  const writes = vi.spyOn(store, 'writeAppState')
  registerNodeControlHandlers(surface, {
    topology: {} as WorkerTopologyStore,
    getPersistenceStore: async () => store,
  })
  const update = (payload: Record<string, unknown>) =>
    surface.invoke(
      { now: () => new Date() },
      {
        kind: 'command',
        id: 'node.update',
        payload: { nodeId: 'note-node', kind: 'note', ...payload },
      },
    )
  return { store, before, writes, update }
}

it('reports the would-be node and writes nothing', async () => {
  const { store, before, writes, update } = await setup()
  const result = await update({ title: 'Review', frame: { width: 320 }, dryRun: true })
  expect(result).toMatchObject({
    ok: true,
    value: {
      changed: true,
      dryRun: true,
      revision: 1,
      node: { id: 'note-node', title: 'Review', frame: { width: 320 } },
    },
  })
  expect(writes).not.toHaveBeenCalled()
  expect(await store.readAppState()).toEqual(before)
})

it('reports the layout refusal the write would get, and writes nothing', async () => {
  const { store, before, writes, update } = await setup()
  // The note stays outside the sibling Space; only its own Space's growth would reach it.
  const result = await update({ frame: { x: 290, y: 24 }, dryRun: true })
  expect(result).toMatchObject({ ok: false, error: { code: 'layout.would_overlap' } })
  // Inside the sibling Space the membership refusal is the answer, as for the write.
  const inside = await update({ frame: { x: 700, y: 24 }, dryRun: true })
  expect(inside).toMatchObject({
    ok: false,
    error: { code: 'common.invalid_input', details: { reason: 'inside_other_space' } },
  })
  expect(writes).not.toHaveBeenCalled()
  expect(await store.readAppState()).toEqual(before)
})

it('reports changed false when nothing would change', async () => {
  const { writes, update } = await setup()
  const result = await update({ frame: { x: 24, y: 24 }, dryRun: true })
  expect(result).toMatchObject({ ok: true, value: { changed: false, dryRun: true, revision: 1 } })
  expect(writes).not.toHaveBeenCalled()
})
