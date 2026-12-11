// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { planSpaceMove } from '../../../src/contexts/workspace/application/nodeControl/spaceMoveLayout'
import { planSpaceUpdate } from '../../../src/contexts/workspace/application/nodeControl/spaceUpdateLayout'
import { normalizePersistedAppState } from '../../../src/platform/persistence/sqlite/normalize'
import { moveFixture } from './nodeControlMove.helpers'

/** Two top-level Spaces S1 (0,0,400,300) and S2 (1000,0,400,300); S2 holds a child C. */
function spaces(options: { s1Rect?: boolean } = {}) {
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
          { id: 'n1', kind: 'note', position: { x: 24, y: 24 }, width: 352, height: 252 },
          { id: 'n2', kind: 'note', position: { x: 1040, y: 40 }, width: 100, height: 80 },
          { id: 'nc', kind: 'note', position: { x: 1220, y: 140 }, width: 100, height: 80 },
        ],
        spaces: [
          {
            id: 's1',
            name: 'Review',
            nodeIds: ['n1'],
            rect: options.s1Rect === false ? null : { x: 0, y: 0, width: 400, height: 300 },
          },
          {
            id: 's2',
            name: 'Progress',
            nodeIds: ['n2'],
            rect: { x: 1000, y: 0, width: 400, height: 300 },
          },
          {
            id: 'c',
            name: 'Nested',
            parentSpaceId: 's2',
            nodeIds: ['nc'],
            rect: { x: 1200, y: 120, width: 180, height: 160 },
          },
        ],
      },
    ],
  })!.workspaces[0]
}

const overlapRefusal = expect.objectContaining({
  code: 'layout.would_overlap',
  details: expect.objectContaining({ next: expect.arrayContaining([expect.any(String)]) }),
})

describe('space.update', () => {
  it('refuses explicit coordinates that drop a Space on its sibling', () => {
    expect(() => planSpaceUpdate(spaces(), { spaceId: 's2', frame: { x: 100, y: 50 } })).toThrow(
      overlapRefusal,
    )
  })

  it('passes with allow-overlap and reports the overlap as a warning', () => {
    const plan = planSpaceUpdate(spaces(), {
      spaceId: 's2',
      frame: { x: 100, y: 50 },
      allowOverlap: true,
    })
    expect(plan.space.rect).toMatchObject({ x: 100 })
    expect(plan.warnings).toEqual(['space_overlap'])
  })

  it('compares a sibling without a stored rect by the bounds of its members', () => {
    expect(() =>
      planSpaceUpdate(spaces({ s1Rect: false }), { spaceId: 's2', frame: { x: 100, y: 50 } }),
    ).toThrow(overlapRefusal)
  })

  it('a refusal suggests commands that work as written', () => {
    try {
      planSpaceUpdate(spaces(), { spaceId: 's2', frame: { x: 100, y: 50 } })
      expect.unreachable()
    } catch (error) {
      const next = (error as { details: { next: string[] } }).details.next
      expect(next).toContain('opencove space move --space s2 --near s1')
      expect(next).toContain('opencove space update --space s2 --x 100 --y 50 --allow-overlap')
    }
  })
})

describe('space.move', () => {
  it('(a) near placement never refuses: it warns when every slot overlaps', () => {
    const crowded = spaces()
    // Fill each slot around S1 with an obstacle Space.
    for (const [index, rect] of [
      { x: 424, y: 0, width: 400, height: 300 },
      { x: 0, y: 324, width: 400, height: 300 },
      { x: -424, y: 0, width: 400, height: 300 },
      { x: 0, y: -324, width: 400, height: 300 },
    ].entries()) {
      crowded.spaces.push({ ...crowded.spaces[0], id: `o${index}`, nodeIds: [], rect })
    }
    const plan = planSpaceMove(crowded, { spaceId: 's2', near: { kind: 'space', spaceId: 's1' } })
    expect(plan.overlaps.length).toBeGreaterThan(0)
    expect(plan.changed).toBe(true)
  })

  it('(a) explicit coordinates onto a sibling are still refused, and pass with allow-overlap', () => {
    expect(() => planSpaceMove(spaces(), { spaceId: 's2', position: { x: 100, y: 50 } })).toThrow(
      overlapRefusal,
    )
    expect(() => planSpaceMove(spaces(), { spaceId: 's2', by: { dx: -900, dy: 0 } })).toThrow(
      overlapRefusal,
    )
    const allowed = planSpaceMove(spaces(), {
      spaceId: 's2',
      position: { x: 100, y: 50 },
      allowOverlap: true,
    })
    expect(allowed.overlaps).toEqual([{ spaceId: 's1', otherSpaceId: 's2' }])
  })

  it('(b) a child moved to the root canvas without coordinates lands beside its former parent', () => {
    const plan = planSpaceMove(spaces(), { spaceId: 'c', to: { kind: 'root' } })
    const child = plan.workspace.spaces.find(space => space.id === 'c')!
    expect(child.parentSpaceId).toBeNull()
    expect(plan.overlaps).toEqual([])
    expect(child.rect).toEqual({ x: 1424, y: 0, width: 180, height: 160 })
    // Members travel with it and keep their offsets.
    expect(plan.workspace.nodes.find(node => node.id === 'nc')!.position).toEqual({
      x: 1444,
      y: 20,
    })
  })

  it('(b) un-nesting with explicit coordinates onto the parent is refused with next', () => {
    expect(() =>
      planSpaceMove(spaces(), {
        spaceId: 'c',
        to: { kind: 'root' },
        position: { x: 1200, y: 120 },
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'layout.would_overlap',
        details: expect.objectContaining({
          next: expect.arrayContaining(['opencove space move --space c --root-canvas']),
        }),
      }),
    )
  })

  it('(c) a sibling without a stored rect is compared by its derived bounds', () => {
    expect(() =>
      planSpaceMove(spaces({ s1Rect: false }), { spaceId: 's2', position: { x: 100, y: 50 } }),
    ).toThrow(overlapRefusal)
  })
})

describe('node.update and node.create with explicit coordinates', () => {
  it('refuses to put a root-canvas node inside a Space it is not a member of', async () => {
    const f = moveFixture(),
      before = structuredClone(f.state())
    await expect(f.update({ nodeId: 'r1', frame: { x: 1500, y: 400 } })).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: {
        reason: 'inside_other_space',
        spaceId: 'other',
        next: expect.arrayContaining(['opencove node move --node r1 --to other']),
      },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.state()).toEqual(before)
  })

  it('refuses to put a root-canvas node over a child Space, and passes with allow-overlap', async () => {
    const f = moveFixture()
    await expect(f.update({ nodeId: 'r1', frame: { x: 1500, y: 60 } })).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'inside_other_space' },
    })
    const allowed = await f.update({ nodeId: 'r1', frame: { x: 1500, y: 60 }, allowOverlap: true })
    expect(allowed.warnings).toEqual(['space_overlap'])
    expect(allowed.node.spaceId).toBeNull()
  })

  it('still lets a root-canvas node move on the open canvas', async () => {
    const f = moveFixture()
    const result = await f.update({ nodeId: 'r1', frame: { x: 0, y: 2000 } })
    expect(result.node.frame).toMatchObject({ x: 0, y: 2000 })
  })

  it('a title-only update of a node that already overlaps a Space is not refused', async () => {
    const f = moveFixture()
    f.workspace().nodes[2].position = { x: 1500, y: 400 }
    await expect(f.update({ nodeId: 'r1', title: 'Progress' })).resolves.toBeDefined()
  })

  it('refuses an explicit create on the root canvas inside a Space', async () => {
    const f = moveFixture()
    await expect(
      f.run({ near: undefined, projectId: 'project', frame: { x: 1500, y: 400 } }),
    ).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'inside_other_space', spaceId: 'other' },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
  })
})
