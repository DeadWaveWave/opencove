import { describe, expect, it } from 'vitest'
import { arrangeWorkspaceAll } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.all'
import { arrangeWorkspaceCanvas } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.canvas'
import { arrangeWorkspaceInSpace } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.inSpace'
import {
  WORKSPACE_ARRANGE_PADDING_PX,
  type WorkspaceArrangeNode,
  type WorkspaceArrangeSpace,
  type WorkspaceArrangeStyle,
} from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.shared'
import { findArrangeContainmentViolations } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.nesting'

type Rect = { x: number; y: number; width: number; height: number }

const VIEWPORT = { width: 1440, height: 900 }
const STYLES: Array<{ name: string; style: WorkspaceArrangeStyle }> = [
  { name: 'standard sizes', style: {} },
  { name: 'preserved sizes', style: { alignCanonicalSizes: false } },
]

function note(id: string, x: number, y: number, width = 300, height = 200): WorkspaceArrangeNode {
  return { id, position: { x, y }, data: { kind: 'note', width, height } }
}

function space(
  id: string,
  rect: Rect,
  nodeIds: string[],
  parentSpaceId: string | null = null,
): WorkspaceArrangeSpace {
  return { id, rect, nodeIds, parentSpaceId }
}

function frameOf(node: WorkspaceArrangeNode): Rect {
  return {
    x: node.position.x,
    y: node.position.y,
    width: node.data.width,
    height: node.data.height,
  }
}

/** I1: every child Space lies inside its parent and every member inside its Space, with padding. */
function expectContainment(
  spaces: WorkspaceArrangeSpace[],
  nodes: WorkspaceArrangeNode[],
  padding = WORKSPACE_ARRANGE_PADDING_PX,
): void {
  expect(findArrangeContainmentViolations({ spaces, nodes, padding })).toEqual([])
}

function rectsOverlap(left: Rect, right: Rect): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  )
}

function rectById(spaces: WorkspaceArrangeSpace[]): Map<string, Rect | null> {
  return new Map(spaces.map(item => [item.id, item.rect]))
}

function positionById(nodes: WorkspaceArrangeNode[]): Map<string, { x: number; y: number }> {
  return new Map(nodes.map(item => [item.id, item.position]))
}

function delta(before: { x: number; y: number }, after: { x: number; y: number }) {
  return { dx: after.x - before.x, dy: after.y - before.y }
}

/** The lab layout: "Research" holds three loose notes and a child "Later" with one note. */
function research() {
  const nodes = [
    note('n1', 400, 700),
    note('n2', 60, 60),
    note('n3', 900, 80),
    note('q', 924, 624),
    note('root', 3000, 3000),
  ]
  const spaces = [
    space('research', { x: 0, y: 0, width: 1500, height: 1100 }, ['n1', 'n2', 'n3']),
    space('later', { x: 900, y: 600, width: 420, height: 300 }, ['q'], 'research'),
  ]
  return { nodes, spaces }
}

/** Three levels: "outer" > "middle" > "inner", each with a note of its own. */
function threeLevels() {
  const nodes = [
    note('o1', 1400, 1500),
    note('m1', 124, 124),
    note('i1', 724, 724),
    note('loose', -2000, 0),
  ]
  const spaces = [
    space('outer', { x: 0, y: 0, width: 2000, height: 2000 }, ['o1']),
    space('middle', { x: 100, y: 100, width: 1100, height: 1000 }, ['m1'], 'outer'),
    space('inner', { x: 700, y: 700, width: 400, height: 300 }, ['i1'], 'middle'),
  ]
  return { nodes, spaces }
}

describe('arrange keeps child Spaces inside their parents', () => {
  it.each(STYLES)('in-Space arrange packs a child Space as a rigid block ($name)', ({ style }) => {
    const { nodes, spaces } = research()
    const result = arrangeWorkspaceInSpace({
      spaceId: 'research',
      nodes,
      spaces,
      viewport: VIEWPORT,
      style,
    })

    expect(result.warnings).toEqual([])
    expect(result.didChange).toBe(true)
    expectContainment(result.spaces, result.nodes)
    // I3: membership, nesting and the child's size never change.
    expect(result.spaces.map(item => [item.id, item.nodeIds, item.parentSpaceId])).toEqual(
      spaces.map(item => [item.id, item.nodeIds, item.parentSpaceId]),
    )
    const before = rectById(spaces).get('later')!
    const after = rectById(result.spaces).get('later')!
    expect({ width: after.width, height: after.height }).toEqual({
      width: before.width,
      height: before.height,
    })
    // The child's member moved by the child's own delta.
    expect(delta(positionById(nodes).get('q')!, positionById(result.nodes).get('q')!)).toEqual(
      delta(before, after),
    )
    // Child Spaces come first: the block sits at the parent's content origin.
    const parent = rectById(result.spaces).get('research')!
    expect({ x: after.x, y: after.y }).toEqual({
      x: parent.x + WORKSPACE_ARRANGE_PADDING_PX,
      y: parent.y + WORKSPACE_ARRANGE_PADDING_PX,
    })
    // Loose root nodes are untouched.
    expect(positionById(result.nodes).get('root')).toEqual({ x: 3000, y: 3000 })
  })

  it.each(STYLES)('in-Space arrange moves every level under a moved child ($name)', ({ style }) => {
    const { nodes, spaces } = threeLevels()
    const result = arrangeWorkspaceInSpace({
      spaceId: 'outer',
      nodes,
      spaces,
      viewport: VIEWPORT,
      style,
    })

    expectContainment(result.spaces, result.nodes)
    const before = rectById(spaces)
    const after = rectById(result.spaces)
    const middleDelta = delta(before.get('middle')!, after.get('middle')!)
    expect(middleDelta).not.toEqual({ dx: 0, dy: 0 })
    expect(delta(before.get('inner')!, after.get('inner')!)).toEqual(middleDelta)
    for (const id of ['m1', 'i1']) {
      expect(delta(positionById(nodes).get(id)!, positionById(result.nodes).get(id)!)).toEqual(
        middleDelta,
      )
    }
    expect(after.get('inner')!.width).toBe(before.get('inner')!.width)
    expect(after.get('middle')!.height).toBe(before.get('middle')!.height)
  })

  it('in-Space arrange of a Space that holds only child Spaces fits it around them', () => {
    const nodes = [note('c1', 324, 324), note('c2', 1024, 1024)]
    const spaces = [
      space('parent', { x: 0, y: 0, width: 2000, height: 2000 }, []),
      space('first', { x: 300, y: 300, width: 400, height: 300 }, ['c1'], 'parent'),
      space('second', { x: 1000, y: 1000, width: 400, height: 300 }, ['c2'], 'parent'),
    ]
    const result = arrangeWorkspaceInSpace({ spaceId: 'parent', nodes, spaces, viewport: VIEWPORT })

    expect(result.didChange).toBe(true)
    expectContainment(result.spaces, result.nodes)
    expect(rectById(result.spaces).get('parent')!.width).toBeLessThan(2000)
  })

  it('in-Space arrange of a child that grows grows its ancestors instead of leaving them', () => {
    const nodes = [note('a', 124, 124), note('b', 124, 124), note('c', 124, 124)]
    const spaces = [
      space('outer', { x: 0, y: 0, width: 600, height: 500 }, []),
      space('child', { x: 100, y: 100, width: 400, height: 300 }, ['a', 'b', 'c'], 'outer'),
    ]
    const result = arrangeWorkspaceInSpace({ spaceId: 'child', nodes, spaces, viewport: VIEWPORT })

    expect(result.didChange).toBe(true)
    expectContainment(result.spaces, result.nodes)
  })

  it.each(STYLES)('canvas arrange moves a child with its root Space ($name)', ({ style }) => {
    const { nodes, spaces } = research()
    const withOther = {
      nodes: [...nodes, note('s1', -1500, 2400)],
      spaces: [...spaces, space('other', { x: -1600, y: 2300, width: 500, height: 400 }, ['s1'])],
    }
    const result = arrangeWorkspaceCanvas({
      ...withOther,
      wrapWidth: 2400,
      viewport: VIEWPORT,
      style,
    })

    expect(result.didChange).toBe(true)
    expectContainment(result.spaces, result.nodes)
    const before = rectById(withOther.spaces)
    const after = rectById(result.spaces)
    // The child keeps its place relative to its parent's loose members: one delta for the tree.
    const parentMove = delta(positionById(nodes).get('n2')!, positionById(result.nodes).get('n2')!)
    expect(delta(before.get('later')!, after.get('later')!)).toEqual(parentMove)
    expect(delta(positionById(nodes).get('q')!, positionById(result.nodes).get('q')!)).toEqual(
      parentMove,
    )
    expect(after.get('later')!.width).toBe(before.get('later')!.width)
  })

  it('canvas arrange never treats a child Space as a block of its own', () => {
    const { nodes, spaces } = threeLevels()
    const result = arrangeWorkspaceCanvas({
      nodes,
      spaces,
      wrapWidth: 2400,
      viewport: VIEWPORT,
    })

    expectContainment(result.spaces, result.nodes)
    const before = rectById(spaces)
    const after = rectById(result.spaces)
    const middle = delta(before.get('middle')!, after.get('middle')!)
    expect(delta(before.get('inner')!, after.get('inner')!)).toEqual(middle)
    expect(delta(positionById(nodes).get('i1')!, positionById(result.nodes).get('i1')!)).toEqual(
      middle,
    )
    expect(delta(positionById(nodes).get('m1')!, positionById(result.nodes).get('m1')!)).toEqual(
      middle,
    )
  })

  it.each(STYLES)('arrange all arranges children before their parents ($name)', ({ style }) => {
    const nodes = [
      note('p1', 1600, 1600),
      note('c1', 124, 124),
      note('c2', 150, 150),
      note('c3', 176, 176),
    ]
    const spaces = [
      space('parent', { x: 0, y: 0, width: 2200, height: 2200 }, ['p1']),
      space('child', { x: 100, y: 100, width: 400, height: 300 }, ['c1', 'c2', 'c3'], 'parent'),
    ]
    const childAlone = arrangeWorkspaceInSpace({
      spaceId: 'child',
      nodes,
      spaces,
      viewport: VIEWPORT,
      style,
    })
    const all = arrangeWorkspaceAll({ nodes, spaces, wrapWidth: 2400, viewport: VIEWPORT, style })

    expect(all.warnings).toEqual([])
    expectContainment(all.spaces, all.nodes)
    const childRect = rectById(all.spaces).get('child')!
    const alone = rectById(childAlone.spaces).get('child')!
    expect({ width: childRect.width, height: childRect.height }).toEqual({
      width: alone.width,
      height: alone.height,
    })
    // The parent packed the child's final block, so the child never grew over a sibling.
    expect(rectsOverlap(childRect, frameOf(all.nodes.find(item => item.id === 'p1')!))).toBe(false)
  })

  it.each(STYLES)('a second arrange changes nothing ($name)', ({ style }) => {
    for (const fixture of [research(), threeLevels()]) {
      const rootId = fixture.spaces[0]!.id
      const inSpace = arrangeWorkspaceInSpace({
        spaceId: rootId,
        ...fixture,
        viewport: VIEWPORT,
        style,
      })
      const inSpaceAgain = arrangeWorkspaceInSpace({
        spaceId: rootId,
        nodes: inSpace.nodes,
        spaces: inSpace.spaces,
        viewport: VIEWPORT,
        style,
      })
      expect(inSpaceAgain.didChange).toBe(false)

      const canvas = arrangeWorkspaceCanvas({
        ...fixture,
        wrapWidth: 2400,
        viewport: VIEWPORT,
        style,
      })
      const canvasAgain = arrangeWorkspaceCanvas({
        nodes: canvas.nodes,
        spaces: canvas.spaces,
        wrapWidth: 2400,
        viewport: VIEWPORT,
        style,
      })
      expect(canvasAgain.didChange).toBe(false)

      const all = arrangeWorkspaceAll({ ...fixture, wrapWidth: 2400, viewport: VIEWPORT, style })
      const allAgain = arrangeWorkspaceAll({
        nodes: all.nodes,
        spaces: all.spaces,
        wrapWidth: 2400,
        viewport: VIEWPORT,
        style,
      })
      expectContainment(all.spaces, all.nodes)
      expect(allAgain.didChange).toBe(false)
    }
  })

  it('keeps today\'s "no room" answer for a kept frame that cannot hold its child blocks', () => {
    const nodes = [note('n1', 24, 24), note('q', 324, 324)]
    const spaces = [
      space('parent', { x: 0, y: 0, width: 800, height: 700 }, ['n1']),
      space('child', { x: 300, y: 300, width: 900, height: 300 }, ['q'], 'parent'),
    ]
    const result = arrangeWorkspaceInSpace({
      spaceId: 'parent',
      nodes,
      spaces,
      viewport: VIEWPORT,
      style: { spaceFit: 'keep' },
    })

    expect(result).toMatchObject({
      warnings: [{ kind: 'space_no_room', spaceId: 'parent' }],
      didChange: false,
    })
    expect(result.nodes).toBe(nodes)
    expect(result.spaces).toBe(spaces)
  })
})

describe('findArrangeContainmentViolations', () => {
  it('names a child outside its parent and a member outside its Space', () => {
    const nodes = [note('inside', 24, 24), note('outside', 5000, 5000)]
    const spaces = [
      space('parent', { x: 0, y: 0, width: 800, height: 600 }, ['inside', 'outside']),
      space('child', { x: 700, y: 500, width: 400, height: 300 }, [], 'parent'),
    ]

    expect(findArrangeContainmentViolations({ spaces, nodes, padding: 0 })).toEqual([
      { kind: 'space_outside_parent', spaceId: 'child', containerId: 'parent' },
      { kind: 'node_outside_space', nodeId: 'outside', containerId: 'parent' },
    ])
  })
})

describe('the packing order (docs/cli/CANVAS_NODE_CONTROL.md)', () => {
  it('packs windows row by row in the order of where they are now, not by name', () => {
    const nodes = [note('A', 24, 300), note('B', 400, 500), note('C', 400, 24), note('D', 24, 24)]
    const result = arrangeWorkspaceInSpace({
      spaceId: 's',
      nodes,
      spaces: [space('s', { x: 0, y: 0, width: 800, height: 800 }, ['A', 'B', 'C', 'D'])],
      viewport: VIEWPORT,
    })
    const order = [...result.nodes]
      .sort((l, r) => l.position.y - r.position.y || l.position.x - r.position.x)
      .map(item => item.id)
    // D and C share the top row (C was above A), then A and B.
    expect(order).toEqual(['D', 'C', 'A', 'B'])
  })
})
