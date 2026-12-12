// @vitest-environment node
import { expect, it } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { concurrentNote } from '../../unit/contexts/nodeControlNear.helpers'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

/** node.update returns what it replaced; node.delete returns the removed content. */
async function setup() {
  const store = createInMemoryPersistenceStore()
  const surface = createControlSurface()
  const initial = createMinimalState('/repo', 'project', 'space') as NodeControlAppState
  const w = initial.workspaces[0]
  w.nodes = [
    {
      ...concurrentNote('note-node'),
      title: 'Progress',
      task: { text: 'Review started' },
      position: { x: 24, y: 24 },
      width: 300,
      height: 200,
    },
  ]
  w.spaces[0] = {
    ...w.spaces[0],
    nodeIds: ['note-node'],
    rect: { x: 0, y: 0, width: 348, height: 248 },
  }
  await store.writeAppState(initial)
  registerNodeControlHandlers(surface, {
    topology: {} as WorkerTopologyStore,
    getPersistenceStore: async () => store,
  })
  const invoke = (id: string, payload: Record<string, unknown>) =>
    surface.invoke({ now: () => new Date() }, { kind: 'command', id, payload })
  return { invoke }
}

it('node.update: previous holds the replaced fields, in a dry run and in the write', async () => {
  const { invoke } = await setup()
  const payload = { nodeId: 'note-node', kind: 'note', data: { text: 'Review done' } }
  const preview = await invoke('node.update', { ...payload, dryRun: true })
  expect(preview).toMatchObject({
    ok: true,
    value: { changed: true, dryRun: true, previous: { data: { text: 'Review started' } } },
  })
  const written = await invoke('node.update', payload)
  expect(written).toMatchObject({
    ok: true,
    value: {
      changed: true,
      node: { data: { text: 'Review done' } },
      previous: { data: { text: 'Review started' } },
    },
  })
  if (!written.ok || !preview.ok) {
    throw new Error('node.update failed')
  }
  expect((written.value as { previous: unknown }).previous).toEqual(
    (preview.value as { previous: unknown }).previous,
  )
  const again = await invoke('node.update', payload)
  expect(again).toMatchObject({ ok: true, value: { changed: false } })
  expect(again.ok && again.value).not.toHaveProperty('previous')
})

it('node.delete: a note row carries the removed text in node.data', async () => {
  const { invoke } = await setup()
  const result = await invoke('node.delete', { nodeId: 'note-node' })
  expect(result).toMatchObject({
    ok: true,
    value: {
      changed: 1,
      results: [
        {
          ok: true,
          node: { id: 'note-node', kind: 'note', data: { kind: 'note', text: 'Review started' } },
        },
      ],
    },
  })
})

it('node.delete: every row carries the frame and an overridden label color, dry run and write alike', async () => {
  const { invoke } = await setup()
  await invoke('node.update', { nodeId: 'note-node', kind: 'note', labelColorOverride: 'green' })
  const rows = []
  for (const dryRun of [true, false]) {
    // eslint-disable-next-line no-await-in-loop -- The dry run, then the real run, on the same state.
    const result = await invoke('node.delete', {
      nodeIds: ['note-node'],
      ...(dryRun ? { dryRun } : {}),
    })
    if (!result.ok) {
      throw new Error('node.delete failed')
    }
    rows.push((result.value as { results: [{ node: unknown }] }).results[0].node)
  }
  expect(rows[0]).toMatchObject({
    frame: { x: 24, y: 24, width: 300, height: 200 },
    labelColor: 'green',
    spaceId: 'space',
  })
  expect(rows[1]).toEqual(rows[0])
})

it('node.delete: a node that follows its Space color has no labelColor', async () => {
  const { invoke } = await setup()
  const result = await invoke('node.delete', { nodeId: 'note-node', dryRun: true })
  expect(result.ok && (result.value as { results: [{ node: object }] }).results[0].node).toEqual(
    expect.not.objectContaining({ labelColor: expect.anything() }),
  )
  expect(result).toMatchObject({
    value: { results: [{ node: { frame: { x: 24, y: 24, width: 300, height: 200 } } }] },
  })
})
