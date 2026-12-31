import { expect, it } from 'vitest'
import { orderPersistedSpaces } from '@shared/sync/canonicalizePersistedAppState'
import { normalizeDurableWorkspace } from '@shared/sync/durableWorkspace'

it('keeps Spaces that never had an order in the order of the list', () => {
  const spaces = ['c', 'a', 'b'].map(id => ({ id, name: id }))
  const workspace = { id: 'project', name: 'Project', path: '/work', nodes: [], spaces }
  const durable = normalizeDurableWorkspace(workspace)!.spaces
  expect(durable.map(space => [space.id, space.sortOrder])).toEqual([
    ['c', 0],
    ['a', 1],
    ['b', 2],
  ])
  // Storage reads them back by that number; equal numbers would sort them by identity instead.
  expect(orderPersistedSpaces(durable).map(space => space.id)).toEqual(['c', 'a', 'b'])
})
