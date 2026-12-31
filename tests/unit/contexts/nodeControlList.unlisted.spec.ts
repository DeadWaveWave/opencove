// @vitest-environment node
import { expect, it } from 'vitest'
import { listNodesForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlUseCases'
import type { ListNodesInput } from '../../../src/shared/contracts/dto/nodeControl'
import { moveFixture, note } from './nodeControlMove.helpers'

/** The move fixture with one window of an unknown kind in the Space "Main" and one on the root canvas. */
async function list(input: ListNodesInput, unknown = true) {
  const f = moveFixture()
  const workspace = f.workspace()
  if (unknown) {
    workspace.nodes = [
      ...workspace.nodes,
      { ...note('board', 500, 100), kind: 'hologram', title: 'Board' },
      { ...note('map', 0, 2000), kind: 'atlas', title: 'Map' },
    ]
    workspace.spaces[0].nodeIds = ['n1', 'board']
  }
  const result = await listNodesForNodeControl({
    store: f.store,
    locatorDeps: {
      caller: { operationId: 'node.list', authority: null },
      listEndpoints: async () => [],
      listMounts: async () => [],
      listWorktreesForMount: async () => [],
      listWorktreesForWorkspace: async () => [],
    },
    input: { projectId: workspace.id, ...input },
  })
  return { ...result, ids: result.nodes.map(node => node.id) }
}

const board = { id: 'board', kind: 'hologram', title: 'Board', spaceId: 'space' }
const map = { id: 'map', kind: 'atlas', title: 'Map', spaceId: null }

it('names the windows of an unknown kind that the list of a project leaves out', async () => {
  const result = await list({})
  expect(result.ids).toEqual(['n1', 'n2', 'r1'])
  expect(result.unlistedNodes).toEqual([board, map])
})

it('names only those of the Space that is asked for', async () => {
  const result = await list({ space: { kind: 'spaceId', spaceId: 'space' } })
  expect(result.ids).toEqual(['n1'])
  expect(result.unlistedNodes).toEqual([board])
  expect(await list({ space: { kind: 'spaceId', spaceId: 'other' } })).not.toHaveProperty(
    'unlistedNodes',
  )
})

it('says nothing without such a window, or when a filter leaves them out anyway', async () => {
  expect(await list({}, false)).not.toHaveProperty('unlistedNodes')
  expect(await list({ kind: 'note' })).not.toHaveProperty('unlistedNodes')
  expect(await list({ spawnedByNodeId: 'n1' })).not.toHaveProperty('unlistedNodes')
})
