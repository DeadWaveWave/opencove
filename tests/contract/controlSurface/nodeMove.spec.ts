// @vitest-environment node
import { expect, it, vi } from 'vitest'
import * as z from 'zod'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import { sessionGrantRule } from '../../../src/app/main/controlSurface/http/sessionGrantPolicy'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import { nodeMoveOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/nodeMove'
import type { MoveNodesResult } from '../../../src/shared/contracts/dto'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import { concurrentNote } from '../../unit/contexts/nodeControlNear.helpers'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

async function setup(
  topology: Partial<WorkerTopologyStore> = {
    listMounts: async ({ projectId }) => ({ projectId, mounts: [] }),
  },
) {
  const store = createInMemoryPersistenceStore(),
    surface = createControlSurface()
  const initial = createMinimalState('/repo', 'project', 'space') as NodeControlAppState
  const w = initial.workspaces[0]
  w.nodes = [
    { ...concurrentNote('note-node'), position: { x: 24, y: 24 }, width: 300, height: 200 },
  ]
  w.spaces[0] = {
    ...w.spaces[0],
    nodeIds: ['note-node'],
    rect: { x: 0, y: 0, width: 600, height: 400 },
  }
  w.spaces.push({
    ...w.spaces[0],
    id: 'review',
    name: 'Review',
    nodeIds: [],
    rect: { x: 1000, y: 0, width: 600, height: 400 },
  })
  await store.writeAppState(initial)
  registerNodeControlHandlers(surface, {
    topology: topology as WorkerTopologyStore,
    getPersistenceStore: async () => store,
  })
  const invoke = (payload: unknown) =>
    surface.invoke({ now: () => new Date() }, { kind: 'command', id: 'node.move', payload })
  return { store, invoke }
}

it('moves a node through the registered operation with one CAS write', async () => {
  const { store, invoke } = await setup()
  const writes = vi.spyOn(store, 'writeAppState')
  const moved = await invoke({ nodeIds: ['note-node'], to: { kind: 'space', spaceId: 'review' } })
  expect(moved.ok).toBe(true)
  const result = (moved as { value: MoveNodesResult }).value
  expect(result).toMatchObject({ changed: true, revision: 2, spaceId: 'review', warnings: [] })
  expect(writes).toHaveBeenCalledTimes(1)
  expect(writes.mock.calls[0][1]).toEqual({ expectedRevision: 1 })
  const saved = (await store.readAppState()) as NodeControlAppState
  const [space, review] = saved.workspaces[0].spaces
  expect(space.nodeIds).toEqual([])
  expect(review.nodeIds).toEqual(['note-node'])
  expect(rectsOverlap(space.rect!, review.rect!)).toBe(false)
  const again = await invoke({ nodeIds: ['note-node'], to: { kind: 'space', spaceId: 'review' } })
  expect(again).toMatchObject({ ok: true, value: { changed: false, revision: 2 } })
})

// #981: the project's path is an allocated metadata directory, its one location is elsewhere.
it('expects a window moved to the root canvas in the default location of a remote project', async () => {
  const listMounts = vi.fn(async () => ({
    projectId: 'project',
    mounts: [{ rootPath: '/srv/work' }],
  }))
  const { store, invoke } = await setup({ listMounts } as never)
  const state = (await store.readAppState()) as NodeControlAppState
  state.workspaces[0].path = '/data/projects/project'
  Object.assign(state.workspaces[0].nodes[0], {
    kind: 'terminal',
    task: null,
    executionDirectory: '/srv/work',
    expectedDirectory: '/srv/work/review',
  })
  await store.writeAppState(state)

  expect(await invoke({ nodeIds: ['note-node'], to: { kind: 'root' } })).toMatchObject({ ok: true })

  const saved = (await store.readAppState()) as NodeControlAppState
  expect(saved.workspaces[0].nodes[0]).toMatchObject({
    executionDirectory: '/srv/work',
    expectedDirectory: '/srv/work',
  })
  expect(listMounts).toHaveBeenCalledExactlyOnceWith({ projectId: 'project' })
})

it.each([
  [{ nodeIds: [], to: { kind: 'root' } }],
  [{ nodeIds: ['note-node'] }],
  [{ nodeIds: ['note-node'], to: { kind: 'root' }, spaceId: 'review' }],
  [{ nodeIds: ['note-node'], to: { kind: 'space' } }],
  [{ nodeIds: ['note-node'], to: { kind: 'root' }, placement: { kind: 'at', x: 1 } }],
  [{ nodeIds: Array.from({ length: 51 }, (_, i) => `n${i}`), to: { kind: 'root' } }],
])('rejects invalid input %j as common.invalid_input', async payload => {
  const { invoke } = await setup()
  expect(await invoke(payload)).toMatchObject({
    ok: false,
    error: { code: 'common.invalid_input' },
  })
})

it('refuses an overlapping explicit placement with layout.would_overlap', async () => {
  const { store, invoke } = await setup()
  const state = (await store.readAppState()) as NodeControlAppState
  state.workspaces[0].spaces[1].rect = { x: 610, y: 0, width: 600, height: 400 }
  await store.writeAppState(state)
  const revision = await store.readAppStateRevision()
  // Inside "space" at its right edge: the padding growth would reach "review".
  const overlap = await invoke({
    nodeIds: ['note-node'],
    to: { kind: 'space', spaceId: 'space' },
    placement: { kind: 'at', x: 290, y: 24 },
  })
  expect(overlap).toMatchObject({
    ok: false,
    error: {
      code: 'layout.would_overlap',
      details: { reason: 'sibling_space_overlap', next: expect.any(Array) },
    },
  })
  expect(await store.readAppStateRevision()).toBe(revision)
})

it('declares a strict wire schema and a grant policy entry', () => {
  expect(() =>
    z.toJSONSchema(nodeMoveOperation.input, { io: 'input', unrepresentable: 'throw' }),
  ).not.toThrow()
  expect(nodeMoveOperation).toMatchObject({ kind: 'command', scope: 'interact' })
  expect(sessionGrantRule('node.move')).toEqual(sessionGrantRule('node.update'))
})
