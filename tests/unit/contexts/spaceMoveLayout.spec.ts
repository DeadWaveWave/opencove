import { expect, it } from 'vitest'
import { planSpaceMove } from '../../../src/contexts/workspace/application/nodeControl/spaceMoveLayout'
import { normalizePersistedAppState } from '../../../src/platform/persistence/sqlite/normalize'

function workspace() {
  return normalizePersistedAppState({
    formatVersion: 1,
    settings: {},
    activeWorkspaceId: 'p',
    workspaces: [
      {
        id: 'p',
        name: 'Project',
        path: '/repo',
        nodes: [
          { id: 'note-a', kind: 'note', position: { x: 40, y: 40 }, width: 200, height: 100 },
          { id: 'note-child', kind: 'note', position: { x: 80, y: 260 }, width: 100, height: 80 },
          { id: 'note-b', kind: 'note', position: { x: 1240, y: 40 }, width: 200, height: 100 },
          { id: 'loose', kind: 'note', position: { x: 3000, y: 3000 }, width: 100, height: 100 },
        ],
        spaces: [
          {
            id: 'a',
            name: 'Review',
            nodeIds: ['note-a'],
            rect: { x: 0, y: 0, width: 800, height: 600 },
          },
          {
            id: 'a-child',
            name: 'Notes',
            parentSpaceId: 'a',
            nodeIds: ['note-child'],
            rect: { x: 40, y: 220, width: 300, height: 200 },
          },
          {
            id: 'b',
            name: 'Planning',
            nodeIds: ['note-b'],
            rect: { x: 1200, y: 0, width: 800, height: 600 },
          },
        ],
      },
    ],
  })!.workspaces[0]
}

it('moves a space with its member nodes and descendant spaces, keeping offsets and membership', () => {
  const initial = workspace()
  const plan = planSpaceMove(initial, { spaceId: 'a', by: { dx: 0, dy: 1000 } })
  const space = (id: string) => plan.workspace.spaces.find(candidate => candidate.id === id)!
  const node = (id: string) => plan.workspace.nodes.find(candidate => candidate.id === id)!
  expect(space('a').rect).toEqual({ x: 0, y: 1000, width: 800, height: 600 })
  expect(space('a-child').rect).toEqual({ x: 40, y: 1220, width: 300, height: 200 })
  expect(node('note-a').position).toEqual({ x: 40, y: 1040 })
  expect(node('note-child').position).toEqual({ x: 80, y: 1260 })
  expect(node('note-b')).toBe(initial.nodes[2])
  expect(node('loose')).toBe(initial.nodes[3])
  expect(plan.workspace.spaces.map(candidate => candidate.nodeIds)).toEqual(
    initial.spaces.map(candidate => candidate.nodeIds),
  )
  expect(plan).toMatchObject({
    delta: { dx: 0, dy: 1000 },
    movedSpaceIds: ['a', 'a-child'],
    movedNodeIds: ['note-a', 'note-child'],
    resizedSpaceIds: [],
    overlaps: [],
    changed: true,
  })
  expect(initial.spaces[0].rect).toEqual({ x: 0, y: 0, width: 800, height: 600 })
})

it('reports a newly overlapping sibling instead of hiding it', () => {
  const plan = planSpaceMove(workspace(), { spaceId: 'a', position: { x: 1000, y: 100 } })
  expect(plan.overlaps).toEqual([{ spaceId: 'a', otherSpaceId: 'b' }])
})

it('places a space next to a reference in the first direction that stays free', () => {
  const plan = planSpaceMove(workspace(), { spaceId: 'a', near: { kind: 'space', spaceId: 'b' } })
  expect(plan.space.rect).toEqual({ x: 2024, y: 0, width: 800, height: 600 })
  expect(plan.overlaps).toEqual([])
  const nearNode = planSpaceMove(workspace(), {
    spaceId: 'a',
    near: { kind: 'node', nodeId: 'loose' },
  })
  expect(nearNode.space.rect).toMatchObject({ x: 3124, y: 3000 })
})

it('nests a space in another space and grows the new parent to contain it', () => {
  const plan = planSpaceMove(workspace(), {
    spaceId: 'b',
    to: { kind: 'space', spaceId: 'a' },
    position: { x: 100, y: 500 },
  })
  const space = (id: string) => plan.workspace.spaces.find(candidate => candidate.id === id)!
  expect(space('b').parentSpaceId).toBe('a')
  expect(space('b').rect).toEqual({ x: 100, y: 500, width: 800, height: 600 })
  expect(space('a').rect).toEqual({ x: 0, y: 0, width: 912, height: 1112 })
  expect(plan.resizedSpaceIds).toEqual(['a'])
  expect(plan.workspace.nodes.find(node => node.id === 'note-b')!.position).toEqual({
    x: 140,
    y: 540,
  })
})

it('un-nests a space to the root canvas without moving it', () => {
  const plan = planSpaceMove(workspace(), { spaceId: 'a-child', to: { kind: 'root' } })
  const child = plan.workspace.spaces.find(space => space.id === 'a-child')!
  expect(child.parentSpaceId).toBeNull()
  expect(child.rect).toEqual({ x: 40, y: 220, width: 300, height: 200 })
  expect(plan).toMatchObject({ previousParentSpaceId: 'a', changed: true })
  // In place, the former parent and child become overlapping siblings: the caller must decide.
  expect(plan.overlaps).toEqual([{ spaceId: 'a', otherSpaceId: 'a-child' }])
})

it.each([
  ['itself', 'a'],
  ['its own descendant', 'a-child'],
])('refuses to move a space into %s', (_label, parent) => {
  expect(() =>
    planSpaceMove(workspace(), { spaceId: 'a', to: { kind: 'space', spaceId: parent } }),
  ).toThrow(expect.objectContaining({ code: 'common.invalid_input' }))
})

it('refuses to nest a Space Worktree inside another Space Worktree', () => {
  const initial = workspace()
  initial.spaces[0].directoryPath = '/trees/review'
  initial.spaces[2].directoryPath = '/trees/planning'
  const worktrees = [
    { path: '/repo', head: null, branch: 'main' },
    { path: '/trees/review', head: null, branch: 'review' },
    { path: '/trees/planning', head: null, branch: 'planning' },
  ]
  expect(() =>
    planSpaceMove(initial, { spaceId: 'b', to: { kind: 'space', spaceId: 'a' } }, worktrees),
  ).toThrow(
    expect.objectContaining({
      code: 'common.invalid_input',
      debugMessage: expect.stringContaining('at most one worktree'),
    }),
  )
  expect(() =>
    planSpaceMove(initial, { spaceId: 'b', to: { kind: 'space', spaceId: 'a' } }),
  ).not.toThrow()
})

it('reports no change when the space is already where it was asked to be', () => {
  const plan = planSpaceMove(workspace(), { spaceId: 'a', position: { x: 0, y: 0 } })
  expect(plan.changed).toBe(false)
})
