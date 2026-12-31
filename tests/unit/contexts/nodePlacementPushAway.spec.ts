// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { convertNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeConvert'
import { moveNodesForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlMove'
import type { NodeControlWorkspace } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { MoveNodesInput } from '../../../src/shared/contracts/dto'
import { pushedBystanders } from '../../../src/contexts/workspace/application/nodeControl/nodePlacementPushAway'
import { fixture } from './nodeControlNear.helpers'
import {
  boxNote,
  cell,
  comparablePushed,
  expectBesideSpace,
  expectCleanPlacement,
  filling,
  fullGrid,
  gridSpace,
  oracleBranch,
  oracleExpectedPushed,
} from './nodePlacementPushAway.helpers'

function gridFixture(rows = 3, cols = 3) {
  const f = fixture()
  const w = f.state().workspaces[0]
  const template = w.spaces[0]
  const grid = fullGrid(template, rows, cols)
  w.nodes = grid.nodes
  w.spaces = grid.spaces
  const create = (spaceId: string) =>
    f.run({ near: undefined, projectId: 'project', space: { kind: 'spaceId', spaceId } })
  const move = (input: MoveNodesInput) =>
    moveNodesForNodeControl({
      store: f.store,
      input,
      listMounts: async () => [],
      assertActive: f.runtime.assertActive,
    })
  const snapshot = () => structuredClone(f.state().workspaces[0]) as NodeControlWorkspace
  return { ...f, template, create, move, snapshot, workspace: () => f.state().workspaces[0] }
}

describe('automatic placement in a full, enclosed Space grows it and pushes neighbours', () => {
  it('3×3 grid: the note lands in the centre Space beside its content; one neighbour moves', async () => {
    const f = gridFixture()
    const before = f.snapshot()
    const result = await f.create('r1c1')
    const after = f.workspace()
    expectCleanPlacement(before, after, { nodeIds: [result.node.id], spaceId: 'r1c1' })
    expectBesideSpace(cell(1, 1), after.nodes.find(node => node.id === result.node.id)!)
    // Below the content is the cheapest side: it pushes one Space by the note's height.
    expect(result.node.frame).toEqual({ x: 648, y: 824, width: 252, height: 172 })
    expect(after.spaces.find(space => space.id === 'r1c1')!.rect).toEqual({
      x: 624,
      y: 424,
      width: 600,
      height: 596,
    })
    expect(result.pushed).toEqual([
      {
        id: 'r2c1',
        kind: 'space',
        title: 'r2c1',
        from: { x: 624, y: 848 },
        to: { x: 624, y: 1020 },
      },
    ])
    // The pushed Space's member travelled with it.
    expect(after.nodes.find(node => node.id === 'r2c1-note')!.position).toEqual({ x: 648, y: 1044 })
    expect(result.warnings).toBeUndefined()
    expect(f.writeAppState).toHaveBeenCalledTimes(1)
  })

  it('a nested full Space whose parent is enclosed: child, parent and neighbours make room', async () => {
    const f = gridFixture()
    const w = f.workspace()
    const centre = w.spaces.find(space => space.id === 'r1c1')!
    const childRect = filling(cell(1, 1))
    w.nodes = w.nodes.filter(node => node.id !== 'r1c1-note')
    w.nodes.push(boxNote('child-note', filling(childRect)))
    centre.nodeIds = []
    w.spaces.push(gridSpace(f.template, 'child', childRect, ['child-note'], 'r1c1'))
    const before = f.snapshot()
    const result = await f.create('child')
    const after = f.workspace()
    expectCleanPlacement(before, after, { nodeIds: [result.node.id], spaceId: 'child' })
    expectBesideSpace(childRect, after.nodes.find(node => node.id === result.node.id)!)
    expect(result.pushed!.map(item => item.id)).toEqual(['r2c1'])
    expect(result.warnings).toBeUndefined()
  })

  it('loose root nodes around a full Space are pushed as nodes', async () => {
    const f = gridFixture(1, 1)
    const w = f.workspace()
    const space = w.spaces[0]
    space.rect = cell(1, 1)
    w.nodes = [
      boxNote('member', filling(cell(1, 1))),
      boxNote('right', { x: 1248, y: 424, width: 300, height: 200 }),
      boxNote('below', { x: 624, y: 848, width: 300, height: 200 }),
      boxNote('left', { x: 300, y: 424, width: 300, height: 200 }),
      boxNote('above', { x: 624, y: 200, width: 300, height: 200 }),
    ]
    space.nodeIds = ['member']
    const before = f.snapshot()
    const result = await f.create(space.id)
    const after = f.workspace()
    expectCleanPlacement(before, after, { nodeIds: [result.node.id], spaceId: space.id })
    expectBesideSpace(cell(1, 1), after.nodes.find(node => node.id === result.node.id)!)
    expect(result.pushed).toEqual([
      expect.objectContaining({ id: 'below', kind: 'node', title: 'below' }),
    ])
  })

  it('a Space without a stored rectangle grows from its shown bounds', async () => {
    const f = gridFixture()
    f.workspace().spaces.find(space => space.id === 'r1c1')!.rect = null
    const before = f.snapshot()
    const result = await f.create('r1c1')
    const after = f.workspace()
    expectCleanPlacement(before, after, { nodeIds: [result.node.id], spaceId: 'r1c1' })
    expectBesideSpace(cell(1, 1), after.nodes.find(node => node.id === result.node.id)!)
    expect(result.pushed!.length).toBe(1)
    expect(result.warnings).toBeUndefined()
  })

  it('node move --to an enclosed full Space pushes; the dry run reports the same list', async () => {
    const f = gridFixture()
    const before = f.snapshot()
    const input = { nodeIds: ['r0c0-note'], to: { kind: 'space', spaceId: 'r1c1' } } as const
    const preview = await f.move({ ...input, dryRun: true })
    expect(f.writeAppState).not.toHaveBeenCalled()
    const result = await f.move(input)
    expect(result.pushed.length).toBeGreaterThan(0)
    expect(preview.pushed).toEqual(result.pushed)
    expect(result.pushed.map(item => item.id)).not.toContain('r0c0-note')
    // Pushed Spaces are reported once, in `pushed`, not as grown Spaces.
    expect(result.spaces.map(space => space.id)).toEqual(['r1c1'])
    expect(result.warnings).toEqual([])
    expectCleanPlacement(before, f.workspace(), { nodeIds: ['r0c0-note'], spaceId: 'r1c1' })
  })

  it('node convert: a larger task in a tight, enclosed Space pushes its neighbours', async () => {
    const f = gridFixture(1, 1)
    const w = f.workspace()
    w.nodes = [
      { ...boxNote('idea', { x: 1024, y: 1024, width: 100, height: 100 }), task: { text: 'Idea' } },
      boxNote('east-note', { x: 1196, y: 1024, width: 100, height: 100 }),
      boxNote('south-note', { x: 1024, y: 1196, width: 100, height: 100 }),
    ]
    w.spaces = [
      gridSpace(f.template, 'tight', { x: 1000, y: 1000, width: 148, height: 148 }, ['idea']),
      gridSpace(f.template, 'east', { x: 1172, y: 1000, width: 148, height: 148 }, ['east-note']),
      gridSpace(f.template, 'south', { x: 1000, y: 1172, width: 148, height: 148 }, ['south-note']),
    ]
    const before = f.snapshot()
    const result = await convertNodeForNodeControl({
      store: f.store,
      input: { nodeId: 'idea', to: 'task' },
      now: new Date('2026-12-01T00:00:00Z'),
    })
    expect(result.node.kind).toBe('task')
    expect(result.pushed.map(item => item.id).sort()).toEqual(['east', 'south'])
    expect(result.warnings).toEqual([])
    expectCleanPlacement(before, f.workspace(), { nodeIds: ['idea'], spaceId: 'tight' })
  })

  it('a placement that needs no push reports an empty list', async () => {
    const f = gridFixture(1, 2)
    f.workspace().nodes = f.workspace().nodes.filter(node => node.id !== 'r0c1-note')
    f.workspace().spaces[1].nodeIds = []
    const result = await f.create('r0c1')
    expect(result.pushed).toEqual([])
    expect(result.warnings).toBeUndefined()
  })

  it('a concurrent change between plan and commit replans; no half push is written', async () => {
    const f = gridFixture()
    const write = f.writeAppState.getMockImplementation()!
    f.writeAppState.mockImplementationOnce(async (next, options) => {
      // Another client moves the Space below the centre far away before this write lands.
      f.advance(state => {
        const w = state.workspaces[0]
        w.spaces.find(space => space.id === 'r2c1')!.rect = { ...cell(2, 1), y: 5000 }
        w.nodes.find(node => node.id === 'r2c1-note')!.position = { x: 648, y: 5024 }
      })
      return write(next, options)
    })
    const replanBase = (() => {
      const base = f.snapshot()
      base.spaces.find(space => space.id === 'r2c1')!.rect = { ...cell(2, 1), y: 5000 }
      base.nodes.find(node => node.id === 'r2c1-note')!.position = { x: 648, y: 5024 }
      return base
    })()
    const result = await f.create('r1c1')
    expect(f.writeAppState).toHaveBeenCalledTimes(2)
    const after = f.workspace()
    // The concurrent position survives: the first plan's push of r2c1 was never applied.
    expect(after.spaces.find(space => space.id === 'r2c1')!.rect).toEqual({
      ...cell(2, 1),
      y: 5000,
    })
    expect(result.pushed).toEqual([])
    expectCleanPlacement(replanBase, after, { nodeIds: [result.node.id], spaceId: 'r1c1' })
  })
})

describe('explicit coordinates are unchanged', () => {
  it('an explicit frame that grows into a neighbour is still refused, nothing is pushed', async () => {
    const f = gridFixture()
    const before = f.snapshot()
    await expect(
      f.run({
        near: undefined,
        projectId: 'project',
        space: { kind: 'spaceId', spaceId: 'r1c1' },
        frame: { x: 1100, y: 450 },
      }),
    ).rejects.toMatchObject({ details: { reason: 'inside_other_space', spaceId: 'r1c2' } })
    expect(f.workspace()).toEqual(before)
  })
})

describe('pushed lists bystanders only', () => {
  it('a rect-less source Space that lost its leftmost member is not pushed; the pushed neighbour is', async () => {
    const f = gridFixture()
    const w = f.workspace()
    // r0c0 has no stored rectangle and two members side by side; the left one moves out.
    const source = w.spaces.find(space => space.id === 'r0c0')!
    source.rect = null
    w.nodes = w.nodes.filter(node => node.id !== 'r0c0-note')
    w.nodes.push(boxNote('left', { x: 24, y: 24, width: 200, height: 150 }))
    w.nodes.push(boxNote('right', { x: 300, y: 24, width: 200, height: 150 }))
    source.nodeIds = ['left', 'right']
    const before = f.snapshot()
    const result = await f.move({ nodeIds: ['left'], to: { kind: 'space', spaceId: 'r1c1' } })
    const after = f.workspace()
    expect(result.pushed.map(item => item.id)).not.toContain('r0c0')
    expect(result.pushed.length).toBeGreaterThan(0)
    expect(comparablePushed(result.pushed)).toEqual(
      oracleExpectedPushed(before, after, oracleBranch(after, 'r1c1'), new Set(['left'])),
    )
  })

  it('pushedBystanders compares a rect-less Space over the members it keeps', () => {
    const f = gridFixture(1, 2)
    const before = f.snapshot()
    const source = before.spaces.find(space => space.id === 'r0c0')!
    source.rect = null
    before.nodes = before.nodes.filter(node => node.id !== 'r0c0-note')
    before.nodes.push(boxNote('left', { x: 24, y: 24, width: 200, height: 150 }))
    before.nodes.push(boxNote('right', { x: 300, y: 24, width: 200, height: 150 }))
    source.nodeIds = ['left', 'right']
    // After: "left" joined r0c1 (the destination), which pushed nothing but a loose note.
    before.nodes.push(boxNote('loose', { x: 0, y: 1000, width: 100, height: 100 }))
    const after = structuredClone(before)
    after.spaces.find(space => space.id === 'r0c0')!.nodeIds = ['right']
    after.spaces.find(space => space.id === 'r0c1')!.nodeIds.push('left')
    after.nodes.find(node => node.id === 'left')!.position = { x: 700, y: 300 }
    after.nodes.find(node => node.id === 'loose')!.position = { x: 0, y: 1200 }
    expect(pushedBystanders(before, after, 'r0c1', new Set(['left']))).toEqual([
      { id: 'loose', kind: 'node', title: 'loose', from: { x: 0, y: 1000 }, to: { x: 0, y: 1200 } },
    ])
  })
})
