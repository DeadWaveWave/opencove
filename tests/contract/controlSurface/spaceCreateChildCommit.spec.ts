// @vitest-environment node
import { expect, it } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerSpaceHandlers } from '../../../src/app/main/controlSurface/handlers/spaceHandlers'
import type { CreateChildSpaceResult } from '../../../src/shared/contracts/dto'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { concurrentNote } from '../../unit/contexts/nodeControlNear.helpers'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

it('space.createChild replays its plan after a concurrent canvas write (review W6)', async () => {
  const store = createInMemoryPersistenceStore()
  const surface = createControlSurface()
  const initial = createMinimalState('/repo', 'project', 'space') as NodeControlAppState
  const w = initial.workspaces[0]
  w.nodes = [
    {
      ...concurrentNote('questions'),
      title: 'Questions',
      position: { x: 82, y: 100 },
      width: 300,
      height: 200,
    },
    {
      ...concurrentNote('ideas'),
      title: 'Ideas',
      position: { x: 420, y: 100 },
      width: 300,
      height: 200,
    },
  ]
  w.spaces[0] = {
    ...w.spaces[0],
    nodeIds: ['questions', 'ideas'],
    rect: { x: 0, y: 0, width: 900, height: 600 },
  }
  await store.writeAppState(initial)
  const write = store.writeAppState.bind(store)
  let concurrent = true
  store.writeAppState = async (state, options) => {
    if (concurrent) {
      // Another writer lands between the create's read and its write: it renames the note.
      concurrent = false
      const other = structuredClone((await store.readAppState()) as NodeControlAppState)
      other.workspaces[0].nodes[1].title = 'Ideas (renamed)'
      await write(other)
    }
    return write(state, options)
  }
  registerSpaceHandlers(surface, async () => store)
  const created = await surface.invoke(
    { now: () => new Date() },
    {
      kind: 'command',
      id: 'space.createChild',
      payload: { parentSpaceId: 'space', name: 'Later', initialNodeIds: ['questions'] },
    },
  )
  expect(created.ok, JSON.stringify(created)).toBe(true)
  const result = (created as { value: CreateChildSpaceResult }).value
  expect(result.pushed?.map(row => [row.id, row.title])).toEqual([['ideas', 'Ideas (renamed)']])
  const saved = (await store.readAppState()) as NodeControlAppState
  // The id the result names is the one stored, and the replay made exactly one new child Space.
  const children = saved.workspaces[0].spaces.filter(space => space.parentSpaceId === 'space')
  expect(children.map(space => space.id)).toEqual([result.childSpace.id])
  expect(saved.workspaces[0].spaces).toHaveLength(2)
  const child = children[0]
  expect(child.nodeIds).toEqual(['questions'])
  // The concurrent write survived the replay.
  expect(saved.workspaces[0].nodes.find(node => node.id === 'ideas')!.title).toBe('Ideas (renamed)')
})
