// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  guardNodeLayout,
  nodeMoveCommands,
} from '../../../src/contexts/workspace/application/nodeControl/nodeLayoutGuard'
import { planSpaceMove } from '../../../src/contexts/workspace/application/nodeControl/spaceMoveLayout'
import { planSpaceUpdate } from '../../../src/contexts/workspace/application/nodeControl/spaceUpdateLayout'
import { moveFixture, note } from './nodeControlMove.helpers'

/**
 * moveFixture: Space "Main" (0,0,1000,800) holds n1; Space "Review" (1400,0,1000,800) holds n2
 * and a child Space; root node r1 ("Progress") sits at (0,1200), 300x200, below "Main".
 */
function fixture() {
  const f = moveFixture()
  f.workspace().nodes[2].title = 'Progress'
  return f
}

describe('intrusion is judged relative to where the node already was', () => {
  /** "Review" grew over r1's corner: r1 already shares 100x100 with it. */
  function grownOver() {
    const f = fixture()
    f.workspace().nodes[2].position = { x: 2300, y: 700 }
    return f
  }

  it('lets a node that already sits partly inside a foreign Space be resized', async () => {
    const f = grownOver()
    const result = await f.update({ nodeId: 'r1', frame: { width: 250 } })
    expect(result.node.frame).toMatchObject({ x: 2300, width: 250 })
    expect(result.node.spaceId).toBeNull()
  })

  it('lets it move out, or less deep', async () => {
    const f = grownOver()
    await expect(f.update({ nodeId: 'r1', frame: { x: 2350 } })).resolves.toMatchObject({
      changed: true,
    })
    await expect(
      f.move({ nodeIds: ['r1'], to: { kind: 'root' }, placement: { kind: 'at', x: 2400, y: 900 } }),
    ).resolves.toMatchObject({ changed: true })
  })

  it('refuses a nudge that takes it deeper, with or without allow-overlap', async () => {
    const f = grownOver(),
      before = structuredClone(f.state())
    for (const allowOverlap of [undefined, true]) {
      await expect(
        f.update({ nodeId: 'r1', frame: { x: 2200 }, allowOverlap }),
      ).rejects.toMatchObject({
        code: 'common.invalid_input',
        details: { reason: 'inside_other_space', spaceId: 'other', nodeId: 'r1' },
      })
    }
    expect(f.state()).toEqual(before)
  })
})

describe('a Space frame write never covers a node that is not its member', () => {
  it.each([undefined, true])('space update --height (allowOverlap=%s)', allowOverlap => {
    const f = fixture()
    let error: unknown
    try {
      planSpaceUpdate(f.workspace(), { spaceId: 'space', frame: { height: 1500 }, allowOverlap })
    } catch (caught) {
      error = caught
    }
    expect(error).toMatchObject({
      code: 'layout.would_overlap',
      details: {
        reason: 'covers_node',
        spaceId: 'space',
        nodeIds: ['r1'],
        next: [
          'opencove node move --node r1 --to space',
          'opencove space move --space space --near r1',
        ],
      },
    })
    expect((error as { debugMessage: string }).debugMessage).toContain('"Progress"')
    expect((error as { debugMessage: string }).debugMessage).toContain('Nothing was changed.')
  })

  it('space move --x/--y', () => {
    const f = fixture()
    expect(() =>
      planSpaceMove(f.workspace(), { spaceId: 'space', position: { x: 0, y: 600 } }),
    ).toThrow(
      expect.objectContaining({ details: expect.objectContaining({ reason: 'covers_node' }) }),
    )
  })

  it('a frame that leaves loose nodes alone passes', () => {
    const f = fixture()
    const plan = planSpaceUpdate(f.workspace(), { spaceId: 'space', frame: { width: 1200 } })
    expect(plan.space.rect).toMatchObject({ width: 1200 })
    expect(plan.warnings).toEqual([])
  })
})

describe('space update --grow grows each side as far as it can', () => {
  it('stops short of a sibling Space and a loose node, keeping the gap', () => {
    const f = fixture()
    const plan = planSpaceUpdate(f.workspace(), { spaceId: 'space', grow: 500 })
    expect(plan.space.rect).toEqual({ x: -500, y: -500, width: 1876, height: 1676 })
    expect(plan.grown).toEqual({ left: 500, top: 500, right: 376, bottom: 376 })
    expect(plan.limitedBy).toEqual([
      {
        side: 'right',
        wanted: 500,
        got: 376,
        by: { kind: 'space', id: 'other', name: 'Review', distance: 400 },
      },
      {
        side: 'bottom',
        wanted: 500,
        got: 376,
        by: { kind: 'node', id: 'r1', name: 'Progress', distance: 400 },
      },
    ])
    expect(plan.warnings).toEqual(['grow_limited'])
  })

  it('grows uniformly with no obstacle and reports no limit', () => {
    const plan = planSpaceUpdate(fixture().workspace(), { spaceId: 'space', grow: 100 })
    expect(plan.space.rect).toEqual({ x: -100, y: -100, width: 1200, height: 1000 })
    expect(plan.grown).toEqual({ left: 100, top: 100, right: 100, bottom: 100 })
    expect(plan.limitedBy).toEqual([])
    expect(plan.warnings).toEqual([])
  })

  it('with allow-overlap grows over sibling Spaces only, never over nodes', () => {
    const plan = planSpaceUpdate(fixture().workspace(), {
      spaceId: 'space',
      grow: 500,
      allowOverlap: true,
    })
    expect(plan.grown).toEqual({ left: 500, top: 500, right: 500, bottom: 376 })
    expect(plan.warnings).toEqual(['space_overlap', 'grow_limited'])
  })

  it('changes nothing when no side can grow, and reports every limit', () => {
    const f = fixture()
    const w = f.workspace()
    w.nodes.push(note('left', -310, 0), note('top', 0, -210), note('right', 1010, 0))
    w.nodes[2].position = { x: 0, y: 810 }
    const plan = planSpaceUpdate(w, { spaceId: 'space', grow: 100 })
    expect(plan.grown).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
    expect(plan.space.rect).toEqual(w.spaces[0].rect)
    expect(plan.workspace.spaces).toEqual(w.spaces)
    expect(plan.limitedBy.map(item => [item.side, item.by.id])).toEqual([
      ['left', 'left'],
      ['right', 'right'],
      ['top', 'top'],
      ['bottom', 'r1'],
    ])
    expect(plan.warnings).toEqual(['grow_limited'])
  })

  /** Root Spaces P (0,0,1000,1000) and S (1030,0,500,500); child C fills P (12 padding). */
  function nested() {
    const w = fixture().workspace()
    w.nodes = []
    w.spaces = [
      {
        ...w.spaces[0],
        id: 'p',
        name: 'P',
        nodeIds: [],
        rect: { x: 0, y: 0, width: 1000, height: 1000 },
      },
      {
        ...w.spaces[0],
        id: 's',
        name: 'S',
        nodeIds: [],
        rect: { x: 1030, y: 0, width: 500, height: 500 },
      },
      {
        ...w.spaces[0],
        id: 'c',
        name: 'C',
        parentSpaceId: 'p',
        nodeIds: [],
        rect: { x: 12, y: 12, width: 976, height: 976 },
      },
    ]
    return w
  }

  it('grow a full child next to the parent’s sibling → grow_limited, P does not overlap S', () => {
    const plan = planSpaceUpdate(nested(), { spaceId: 'c', grow: 100 })
    expect(plan.grown).toEqual({ left: 100, top: 100, right: 6, bottom: 100 })
    expect(plan.limitedBy).toEqual([
      {
        side: 'right',
        wanted: 100,
        got: 6,
        by: {
          kind: 'parent',
          id: 'p',
          name: 'P',
          by: { kind: 'space', id: 's', name: 'S', distance: 30 },
        },
      },
    ])
    expect(plan.warnings).toEqual(['grow_limited'])
    const p = plan.workspace.spaces.find(space => space.id === 'p')!.rect!
    expect(p.x + p.width).toBe(1006)
  })

  it('limits a grandchild by a root node its grandparent would cover', () => {
    const w = nested()
    w.spaces.push({
      ...w.spaces[2],
      id: 'g',
      name: 'G',
      parentSpaceId: 'c',
      rect: { x: 24, y: 24, width: 952, height: 952 },
    })
    w.spaces = w.spaces.filter(space => space.id !== 's')
    w.nodes.push({ ...note('loose', 1050, 300), title: 'Loose' })
    const plan = planSpaceUpdate(w, { spaceId: 'g', grow: 100 })
    // P may reach 1050 - 24 = 1026; G's edge stays 2 * 12 inside it.
    expect(plan.grown!.right).toBe(26)
    expect(plan.limitedBy).toEqual([
      {
        side: 'right',
        wanted: 100,
        got: 26,
        by: {
          kind: 'parent',
          id: 'p',
          name: 'P',
          by: { kind: 'node', id: 'loose', name: 'Loose', distance: 50 },
        },
      },
    ])
    expect(plan.warnings).toEqual(['grow_limited'])
  })

  it('never suggests --near an ancestor of the Space, nor a Space at another level', () => {
    let next: string[] = []
    try {
      planSpaceUpdate(nested(), { spaceId: 'c', frame: { width: 1100 } })
    } catch (caught) {
      next = (caught as { details: { next: string[] } }).details.next
    }
    expect(next.length).toBeGreaterThan(0)
    expect(next).toEqual(['opencove space update --space c --width 1100 --allow-overlap'])
  })

  it('with allow-overlap a sibling Space no longer limits; nodes still do', () => {
    const f = fixture()
    const w = f.workspace()
    w.nodes.push(note('left', -310, 0), note('top', 0, -210))
    w.nodes[2].position = { x: 0, y: 810 }
    w.spaces[1].rect = { x: 1010, y: 0, width: 1000, height: 800 }
    w.nodes[1].position = { x: 1100, y: 100 }
    w.spaces[2].rect = { x: 1450, y: 50, width: 400, height: 300 }
    const limited = planSpaceUpdate(w, { spaceId: 'space', grow: 100 })
    expect(limited.grown).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
    expect(limited.limitedBy.find(item => item.side === 'right')?.by).toMatchObject({
      kind: 'space',
      id: 'other',
    })
    const plan = planSpaceUpdate(w, { spaceId: 'space', grow: 100, allowOverlap: true })
    expect(plan.grown).toEqual({ left: 0, top: 0, right: 100, bottom: 0 })
    expect(plan.warnings).toEqual(['space_overlap', 'grow_limited'])
  })
})

describe('automatic placement only warns when a Space ends up covering a non-member', () => {
  it('reports space_covers_node for a newly covered node, never refuses', () => {
    const before = fixture().workspace()
    const after = structuredClone(before)
    // Automatic growth of "Main" down over the root node r1.
    after.spaces[0].rect = { x: 0, y: 0, width: 1000, height: 1500 }
    expect(guardNodeLayout({ before, after, explicit: false })).toEqual(['space_covers_node'])
  })

  it('stays silent for a cover that already existed and did not grow', () => {
    const before = fixture().workspace()
    before.spaces[0].rect = { x: 0, y: 0, width: 1000, height: 1500 }
    const after = structuredClone(before)
    after.nodes[0].position = { x: 120, y: 100 }
    expect(guardNodeLayout({ before, after, explicit: false })).toEqual([])
  })

  it('reports both codes when growth hits a sibling and a node', () => {
    const before = fixture().workspace()
    const after = structuredClone(before)
    after.spaces[0].rect = { x: 0, y: 0, width: 1500, height: 1500 }
    expect(guardNodeLayout({ before, after, explicit: false })).toEqual([
      'space_overlap',
      'space_covers_node',
    ])
  })
})

/** Refusals name Spaces and nodes by name; IDs stay in details and in next. */
describe('layout refusals name things the way the canvas does', () => {
  const caught = async (promise: Promise<unknown>) =>
    promise.then(
      () => undefined,
      (error: { code: string; debugMessage: string; details: Record<string, unknown> }) => error,
    )
  const throws = (action: () => unknown) => caught(Promise.resolve().then(action))

  it('covers_node: names only, and each next command resolves it', async () => {
    const f = fixture()
    const error = (await throws(() =>
      planSpaceUpdate(f.workspace(), { spaceId: 'space', frame: { height: 1500 } }),
    ))!
    expect(error.debugMessage).toBe(
      'This would draw Space "Main" over node "Progress", which is not its member. Coordinates never change membership; --allow-overlap does not apply. Nothing was changed.',
    )
    expect(error.details).toMatchObject({ spaceId: 'space', nodeIds: ['r1'] })
    // space move --near places the Space automatically: it is never refused for covering.
    const moved = planSpaceMove(f.workspace(), {
      spaceId: 'space',
      reference: { kind: 'node', nodeId: 'r1' },
    })
    expect(moved.warnings).not.toContain('space_covers_node')
  })

  it('a moved Space is named as the one that would overlap, without node wording', async () => {
    const f = fixture()
    const error = (await throws(() =>
      planSpaceMove(f.workspace(), { spaceId: 'other', position: { x: 500, y: 0 } }),
    ))!
    expect(error.code).toBe('layout.would_overlap')
    expect(error.debugMessage).toBe(
      'These coordinates would make Space "Review" overlap its sibling Space "Main". Nothing was changed.',
    )
  })

  it('inside_other_space: names only; the destination ID is in details', async () => {
    const f = fixture()
    const error = (await caught(f.update({ nodeId: 'r1', frame: { x: 1500, y: 100 } })))!
    expect(error.debugMessage).toBe(
      'The requested position puts node "Progress" inside Space "Review", but it belongs to the root canvas. Coordinates never change membership; --allow-overlap does not apply. Nothing was changed.',
    )
    expect(error.details).toMatchObject({ spaceId: 'other', nodeId: 'r1', destinationId: null })
    // r1 is already on the root canvas: moving it there would be a no-op, so it is not offered.
    expect(error.details.next).toEqual(['opencove node move --node r1 --to other'])
  })

  it('outside_destination: names the Space only', async () => {
    const f = fixture()
    const error = (await caught(
      f.move({
        nodeIds: ['r1'],
        to: { kind: 'space', spaceId: 'space' },
        placement: { kind: 'at', x: -2000, y: 0 },
      }),
    ))!
    expect(error.debugMessage).toMatch(/^The requested position lies outside Space "Main" \(x /)
    expect(error.details).toMatchObject({ reason: 'outside_destination', destinationId: 'space' })
  })

  it('node update overlap: next repeats the given geometry as --x/--y/--width/--height', async () => {
    const f = fixture()
    const frame = { x: 1050, width: 340 }
    const error = (await caught(f.update({ nodeId: 'n1', frame })))!
    expect(error.code).toBe('layout.would_overlap')
    expect(error.debugMessage).toBe(
      'These coordinates would make Space "Main" overlap its sibling Space "Review". Coordinates never change which Space a node belongs to. Nothing was changed.',
    )
    expect(error.details.next).toEqual([
      'opencove node move --node n1 --to other',
      'opencove node update --node n1 --x 1050 --width 340 --allow-overlap',
    ])
    await expect(f.update({ nodeId: 'n1', frame, allowOverlap: true })).resolves.toMatchObject({
      changed: true,
      warnings: ['space_overlap'],
    })
  })
})

it('never builds a node move without a node', () => {
  expect(nodeMoveCommands([], '--to space')).toEqual([])
  expect(nodeMoveCommands(['a', 'b'], '--root-canvas')).toEqual([
    'opencove node move --node a --node b --root-canvas',
  ])
})
