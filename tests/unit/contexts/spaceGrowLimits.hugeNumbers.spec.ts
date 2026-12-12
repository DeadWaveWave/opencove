// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { planSpaceGrow } from '../../../src/contexts/workspace/application/nodeControl/spaceGrowLimits'
import { planChildSpaceCreate } from '../../../src/contexts/workspace/application/nodeControl/childSpaceCreate'
import {
  MAX_GRID_CELLS,
  resolveDenseGridAutoPlacement,
} from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.gridPacking'
import { arrangeWorkspaceInSpace } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.inSpace'
import { planSpaceUpdate } from '../../../src/contexts/workspace/application/nodeControl/spaceUpdateLayout'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import type { NodeControlWorkspace } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { moveFixture, note } from './nodeControlMove.helpers'
import { arrangeCanvasForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlArrange'

/** Parent Space "Main" holding child "Kid" and a note far outside the canvas domain. */
function hostile(noteX: number): NodeControlWorkspace {
  const w = moveFixture().workspace()
  w.nodes = [{ ...note('far', noteX, 100), title: 'Far' }]
  w.spaces = [
    {
      ...w.spaces[0],
      id: 'main',
      name: 'Main',
      nodeIds: ['far'],
      rect: { x: 0, y: 0, width: 1000, height: 800 },
    },
    {
      ...w.spaces[0],
      id: 'kid',
      name: 'Kid',
      parentSpaceId: 'main',
      nodeIds: [],
      rect: { x: 100, y: 100, width: 300, height: 200 },
    },
  ]
  return w
}

const finite = (value: unknown): boolean =>
  typeof value === 'number'
    ? Number.isFinite(value)
    : Array.isArray(value)
      ? value.every(finite)
      : value && typeof value === 'object'
        ? Object.values(value).every(finite)
        : true

describe('the layout planners end for any finite input (security H1)', () => {
  it('the review reproduction: grow 1e308 with a note at x=2e16 returns a finite plan', () => {
    const plan = planSpaceGrow(hostile(2e16), 'kid', 1e308, false)
    expect(finite(plan.frame)).toBe(true)
    expect(finite(plan.grown)).toBe(true)
  })

  it('random huge and odd finite rects: grow and create --in return, with finite results', () => {
    let seed = 3
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const pick = () =>
      [1e308, 2e16, 2 ** 53 + 2, 1e7, -2e16, 0.5, 1e-9, 123.456][Math.floor(random() * 8)]
    let planned = 0
    for (let round = 0; round < 60; round += 1) {
      const w = hostile(pick())
      w.nodes[0].position.y = pick()
      w.nodes[0].width = Math.abs(pick())
      w.spaces[0].rect = { x: -Math.abs(pick()), y: -1, width: 2 + Math.abs(pick()), height: 1000 }
      // It returns a finite plan, or refuses state whose arithmetic leaves the finite range.
      try {
        const plan = planSpaceGrow(w, 'kid', Math.abs(pick()), round % 2 === 0)
        expect(finite(plan.frame), `round ${round}`).toBe(true)
        planned += 1
      } catch (error) {
        expect(error, `round ${round}`).toMatchObject({ code: 'common.invalid_input' })
      }
      try {
        planChildSpaceCreate({
          workspace: w,
          input: { parentSpaceId: 'main', name: 'Grand', initialNodeIds: ['far'] },
          createId: () => 'grand',
          defaultName: count => `Space ${count}`,
        })
      } catch {
        // A refusal is fine: the planner returned.
      }
    }
    expect(planned).toBeGreaterThan(20)
  })

  it('the arrange grid refuses an item that would need more cells than the limit', () => {
    expect(() =>
      resolveDenseGridAutoPlacement({
        items: [{ id: 'huge', colSpan: 1, rowSpan: 2e16 }],
        columnCount: 4,
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'common.invalid_input',
        debugMessage: expect.stringContaining(`more than the limit of ${MAX_GRID_CELLS}`),
      }),
    )
  })

  it('the grid measures what it allocates: columns times rows (review 9, finding 2)', () => {
    // Small spans, but 3e7 columns: the old cap (sum of spans) let this allocate gigabytes.
    let error: unknown
    try {
      resolveDenseGridAutoPlacement({
        items: [{ id: 'a', colSpan: 2, rowSpan: 2 }],
        columnCount: 3e7,
      })
    } catch (caught) {
      error = caught
    }
    // An honest refusal, not `common.unexpected` (review 9, finding 3).
    expect(error).toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'arrange_too_large' },
    })
    expect((error as { debugMessage: string }).debugMessage).toMatch(
      /^The canvas is too large to arrange: .* Nothing was changed\.$/,
    )
  })

  it('arranging a Space 4e9 wide (keep size) asks the grid for at most 64 columns', () => {
    const nodes = Array.from({ length: 6 }, (_, index) => ({
      id: `n${index}`,
      position: { x: 100 + index * 400, y: 100 },
      data: { kind: 'note' as const, width: 300, height: 200 },
    }))
    const spaces = [
      {
        id: 'wide',
        rect: { x: 0, y: 0, width: 4e9, height: 2000 },
        nodeIds: nodes.map(node => node.id),
        parentSpaceId: null,
      },
    ]
    const started = Date.now()
    const result = arrangeWorkspaceInSpace({
      spaceId: 'wide',
      nodes,
      spaces,
      viewport: { width: 1440, height: 900 },
      style: { spaceFit: 'keep' },
    })
    expect(Date.now() - started).toBeLessThan(2000)
    expect(result.nodes.every(node => finite(node.position))).toBe(true)
  })

  it('the corner pass cap grows nothing: state far outside the domain never ends overlapping', () => {
    let seed = 5
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let round = 0; round < 80; round += 1) {
      const base = 1e17 * (1 + Math.floor(random() * 4))
      const w = hostile(base + 1e6)
      const target = { x: base, y: base, width: 3000, height: 2000 }
      w.spaces[0].rect = { x: base - 1e7, y: base - 1e7, width: 3e7, height: 3e7 }
      w.spaces[1].rect = target
      // Diagonal neighbours a few float steps from each corner.
      w.nodes = [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].map(([sx, sy], index) => ({
        ...note(`d${index}`, 0, 0),
        position: {
          x:
            sx < 0
              ? base - 300 - 32 * (1 + Math.floor(random() * 3))
              : base + 3000 + 32 * (1 + Math.floor(random() * 3)),
          y:
            sy < 0
              ? base - 200 - 32 * (1 + Math.floor(random() * 3))
              : base + 2000 + 32 * (1 + Math.floor(random() * 3)),
        },
      }))
      w.spaces[0].nodeIds = w.nodes.map(node => node.id)
      const plan = planSpaceGrow(w, 'kid', 1e6, false)
      for (const node of w.nodes) {
        const rect = { ...node.position, width: node.width, height: node.height }
        expect(rectsOverlap(plan.frame, rect), `round ${round}, ${node.id}`).toBe(false)
      }
    }
  })

  it('grows that add up past the domain are refused: outside_canvas_domain, nothing changed', () => {
    const w = hostile(500)
    w.spaces[0].rect = { x: 9_000_000, y: 0, width: 990_000, height: 800 }
    w.spaces[1].rect = { x: 9_100_000, y: 100, width: 300, height: 200 }
    w.nodes = []
    w.spaces[0].nodeIds = []
    let error: unknown
    try {
      planSpaceUpdate(w, { spaceId: 'kid', grow: 1_000_000 })
    } catch (caught) {
      error = caught
    }
    expect(error).toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'outside_canvas_domain' },
    })
    expect((error as { debugMessage: string }).debugMessage).toMatch(
      /^Space "(Kid|Main)" would end outside the canvas .*Nothing was changed\.$/,
    )
    // In range, the same grow still works.
    expect(() => planSpaceUpdate(w, { spaceId: 'kid', grow: 100 })).not.toThrow()
  })
})

describe('canvas.arrange and node.create keep to the canvas domain', () => {
  /** Space Review already lies outside the domain, Space Main inside it. */
  function outsideReview() {
    const f = moveFixture()
    const w = f.state().workspaces[0]
    w.spaces = w.spaces.filter(space => space.id !== 'child')
    w.spaces[1] = {
      ...w.spaces[1],
      nodeIds: ['n2'],
      rect: { x: 0, y: -10_002_000, width: 1000, height: 800 },
    }
    w.nodes[1].position = { x: 100, y: -10_001_900 }
    return { f, w }
  }

  it('an arrange that would write a frame outside the domain is refused, dry run alike', async () => {
    const { f, w } = outsideReview()
    const before = structuredClone(w)
    for (const dryRun of [true, false]) {
      let error: unknown
      try {
        await arrangeCanvasForNodeControl({
          store: f.store,
          input: { projectId: w.id, dryRun },
        })
      } catch (caught) {
        error = caught
      }
      expect(error, `dryRun ${dryRun}`).toMatchObject({
        code: 'common.invalid_input',
        details: { reason: 'outside_canvas_domain' },
      })
    }
    expect(f.state().workspaces[0]).toEqual(before)
  })

  it('an arrange inside the domain still runs', async () => {
    const { f, w } = outsideReview()
    w.spaces[1].rect = { x: 0, y: -9_000_000, width: 1000, height: 800 }
    w.nodes[1].position = { x: 100, y: -8_999_900 }
    const result = await arrangeCanvasForNodeControl({ store: f.store, input: { projectId: w.id } })
    expect(result.changed).toBe(true)
  })

  it('a create without coordinates in a Space beyond the domain says so and lists what', async () => {
    const { f } = outsideReview()
    let error: unknown
    try {
      await f.run({ near: undefined, space: { kind: 'spaceId', spaceId: 'other' } })
    } catch (caught) {
      error = caught
    }
    expect(error).toMatchObject({
      code: 'common.invalid_input',
      details: {
        reason: 'outside_canvas_domain',
        outside: expect.arrayContaining([expect.objectContaining({ kind: 'node' })]),
      },
    })
    const message = (error as { debugMessage: string }).debugMessage
    expect(message).toBe(
      'The new note would lie outside the canvas (every edge within ±10000000); ' +
        'Space "Review" already reaches beyond it. Nothing was created.',
    )
    expect(message).not.toContain('coordinates')
  })
})
