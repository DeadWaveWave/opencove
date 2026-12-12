// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import { planSpaceGrow } from '../../../src/contexts/workspace/application/nodeControl/spaceGrowLimits'
import { planSpaceUpdate } from '../../../src/contexts/workspace/application/nodeControl/spaceUpdateLayout'
import { moveFixture, note } from './nodeControlMove.helpers'

/**
 * Root Spaces only: "Research" (1158,0,600,400) with "Main" beside it on the left, 12 away, as
 * automatic placement leaves sibling Spaces. Nothing lies above, below or to the right.
 */
function besideFixture() {
  const w = moveFixture().workspace()
  w.nodes = []
  w.spaces = [
    {
      ...w.spaces[0],
      id: 'main',
      name: 'Main',
      nodeIds: [],
      rect: { x: 0, y: 0, width: 1146, height: 400 },
    },
    {
      ...w.spaces[0],
      id: 'research',
      name: 'Research',
      nodeIds: [],
      rect: { x: 1158, y: 0, width: 600, height: 400 },
    },
  ]
  return w
}

describe('a grow side is limited only by what lies directly ahead of it', () => {
  it('a sibling beside the Space limits only the side that faces it', () => {
    const plan = planSpaceGrow(besideFixture(), 'research', 300, false)
    expect(plan.grown).toEqual({ left: 0, top: 300, right: 300, bottom: 300 })
    expect(plan.limitedBy).toEqual([
      {
        side: 'left',
        wanted: 300,
        got: 0,
        by: { kind: 'space', id: 'main', name: 'Main', distance: 12 },
      },
    ])
  })

  it('an obstacle ahead keeps the placement gap; one beside or diagonal never limits', () => {
    const w = besideFixture()
    // Below Research, 100 away: ahead of the bottom side. Diagonal to the top right: not ahead.
    w.nodes = [
      { ...note('below', 1300, 500), title: 'Below' },
      { ...note('corner', 1900, -400), title: 'Corner' },
    ]
    const plan = planSpaceGrow(w, 'research', 50, false)
    expect(plan.grown).toEqual({ left: 0, top: 50, right: 50, bottom: 50 })
    const deep = planSpaceGrow(w, 'research', 300, false)
    expect(deep.grown.bottom).toBe(76)
    expect(deep.limitedBy.find(item => item.side === 'bottom')).toEqual({
      side: 'bottom',
      wanted: 300,
      got: 76,
      by: { kind: 'node', id: 'below', name: 'Below', distance: 100 },
    })
  })

  it('two free sides that would meet a diagonal obstacle in the grown corner shrink the side that loses less', () => {
    const w = besideFixture()
    // Diagonal to the top-right corner of Research: 100 to the right of it, 40 above it.
    w.nodes = [{ ...note('corner', 1858, -240), title: 'Corner' }]
    const research = w.spaces[1].rect!
    const plan = planSpaceGrow(w, 'research', 300, false)
    // Top keeps 40 - 24 = 16 (loses 284); right keeps 100 - 24 = 76 (loses 224): right shrinks.
    expect(plan.grown).toEqual({ left: 0, top: 300, right: 76, bottom: 300 })
    expect(plan.limitedBy.map(item => [item.side, item.by.id])).toEqual([
      ['left', 'main'],
      ['right', 'corner'],
    ])
    const corner = w.nodes[0]
    expect(
      rectsOverlap(plan.frame, { ...corner.position, width: corner.width, height: corner.height }),
    ).toBe(false)
    expect(plan.frame.x).toBe(research.x)
  })

  it('a grow that fully worked reports no limit and no warning', () => {
    const w = besideFixture()
    const plan = planSpaceUpdate(w, { spaceId: 'research', grow: 300, allowOverlap: true })
    expect(plan.grown).toEqual({ left: 300, top: 300, right: 300, bottom: 300 })
    expect(plan.limitedBy).toEqual([])
    expect(plan.warnings).toEqual(['space_overlap'])
    const free = planSpaceUpdate(w, { spaceId: 'research', grow: 300 })
    expect(free.warnings).toEqual(['grow_limited'])
    const main = planSpaceUpdate(w, { spaceId: 'main', grow: 10 })
    // Main's right side faces Research 12 away: limited; its other sides grow fully.
    expect(main.grown).toEqual({ left: 10, top: 10, right: 0, bottom: 10 })
  })

  it('a grow where nothing can grow changes nothing, with the same limits', () => {
    const w = besideFixture()
    w.nodes = [note('top', 1158, -210), note('right', 1768, 0), note('bottom', 1158, 410)]
    const plan = planSpaceUpdate(w, { spaceId: 'research', grow: 100 })
    expect(plan.grown).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
    expect(plan.limitedBy.map(item => item.side)).toEqual(['left', 'right', 'top', 'bottom'])
    expect(plan.space.rect).toEqual(w.spaces[1].rect)
    expect(plan.warnings).toEqual(['grow_limited'])
  })
})

type Rect = { x: number; y: number; width: number; height: number }

const xGap = (a: Rect, b: Rect) => Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width))
const yGap = (a: Rect, b: Rect) => Math.max(0, b.y - (a.y + a.height), a.y - (b.y + b.height))
const acrossX = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width
const acrossY = (a: Rect, b: Rect) => a.y < b.y + b.height && b.y < a.y + a.height

/**
 * The gap rule: where an obstacle lies directly beside or ahead of the grown Space, the distance
 * on the axis that separates them is at least the gap, unless it was already smaller (then it did
 * not shrink). A diagonal neighbour has no gap to keep.
 */
function expectGapKept(before: Rect, after: Rect, obstacle: Rect, gap: number, label: string) {
  expect(rectsOverlap(after, obstacle), label).toBe(false)
  if (acrossY(after, obstacle)) {
    expect(xGap(after, obstacle), label).toBeGreaterThanOrEqual(
      Math.min(gap, xGap(before, obstacle)),
    )
  }
  if (acrossX(after, obstacle)) {
    expect(yGap(after, obstacle), label).toBeGreaterThanOrEqual(
      Math.min(gap, yGap(before, obstacle)),
    )
  }
}

describe('a grow keeps clear of what it must not cover, at every level (seeded property)', () => {
  it('holds for sibling Spaces, loose nodes and one or two levels of nesting', () => {
    let seed = 11
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const between = (low: number, high: number) => Math.round(low + random() * (high - low))
    const GAP = 24
    let nestedRounds = 0
    let limitedRounds = 0
    let nestedSpaceObstacleRounds = 0
    type Item = { kind: 'space' | 'node'; rect: Rect }
    /** 0–3 nodes or child Spaces inside `parent` (keeping `margin`), clear of `keepOut` and each other. */
    const fill = (parent: Rect, keepOut: Rect, margin: number, size: [number, number]) => {
      const items: Item[] = []
      const tries = between(1, 4)
      for (let index = 0; index < tries; index += 1) {
        const rect = {
          x: between(parent.x + margin, parent.x + parent.width - margin - size[0]),
          y: between(parent.y + margin, parent.y + parent.height - margin - size[1]),
          width: size[0],
          height: size[1],
        }
        if (!rectsOverlap(rect, keepOut) && !items.some(other => rectsOverlap(other.rect, rect))) {
          items.push({ kind: random() < 0.5 ? 'space' : 'node', rect })
        }
      }
      return items
    }
    for (let round = 0; round < 400; round += 1) {
      const w = moveFixture().workspace()
      const base = w.spaces[0]
      const depth = round % 3
      const outer: Rect = { x: 0, y: 0, width: 1000, height: 800 }
      const middle: Rect = { x: 100, y: 100, width: 500, height: 400 }
      // T leaves room inside B for neighbours of its own.
      const inner: Rect = { x: 250, y: 230, width: 200, height: 140 }
      const spaces = [{ ...base, id: 'a', name: 'A', nodeIds: [] as string[], rect: outer }]
      if (depth >= 1) {
        spaces.push({ ...base, id: 'b', name: 'B', parentSpaceId: 'a', nodeIds: [], rect: middle })
      }
      if (depth === 2) {
        spaces.push({ ...base, id: 't', name: 'T', parentSpaceId: 'b', nodeIds: [], rect: inner })
      }
      const targetId = depth === 0 ? 'a' : depth === 1 ? 'b' : 't'
      const outerSpaceId = 'a'
      // Root sibling Spaces and loose nodes around A; nodes and child Spaces inside A beside B,
      // and inside B beside T.
      const rootRects: Item[] = []
      const rootCount = between(2, 7)
      for (let index = 0; index < rootCount; index += 1) {
        const rect = {
          x: between(-900, 1900),
          y: between(-800, 1600),
          width: between(150, 500),
          height: between(120, 400),
        }
        if (rectsOverlap(rect, outer) || rootRects.some(other => rectsOverlap(other.rect, rect))) {
          continue
        }
        rootRects.push({ kind: random() < 0.5 ? 'space' : 'node', rect })
      }
      const inA = depth >= 1 ? fill(outer, middle, 24, [150, 120]) : []
      const inB = depth === 2 ? fill(middle, inner, 12, [90, 70]) : []
      if ([...inA, ...inB].some(item => item.kind === 'space')) {
        nestedSpaceObstacleRounds += 1
      }
      const nodeOf = (id: string, rect: Rect) => ({
        ...note(id, rect.x, rect.y),
        width: rect.width,
        height: rect.height,
      })
      const levelItems: [string | undefined, string, Item[]][] = [
        [undefined, 'r', rootRects],
        ['a', 'a', inA],
        ['b', 'b', inB],
      ]
      w.nodes = levelItems.flatMap(([, prefix, items]) =>
        items.flatMap((item, index) =>
          item.kind === 'node' ? [nodeOf(`${prefix}${index}`, item.rect)] : [],
        ),
      )
      for (const [parentId, prefix, items] of levelItems) {
        const owner = spaces.find(space => space.id === parentId)
        if (owner) {
          owner.nodeIds = items.flatMap((item, index) =>
            item.kind === 'node' ? [`${prefix}${index}`] : [],
          )
        }
      }
      w.spaces = [
        ...spaces,
        ...levelItems.flatMap(([parentId, prefix, items]) =>
          items.flatMap((item, index) =>
            item.kind === 'space'
              ? [
                  {
                    ...base,
                    id: `s${prefix}${index}`,
                    name: `S${prefix}${index}`,
                    ...(parentId ? { parentSpaceId: parentId } : {}),
                    nodeIds: [],
                    rect: item.rect,
                  },
                ]
              : [],
          ),
        ),
      ]
      const amount = between(30, 700)
      const plan = planSpaceUpdate(w, { spaceId: targetId, grow: amount })
      if (plan.limitedBy!.length) {
        limitedRounds += 1
      }
      if (depth > 0) {
        nestedRounds += 1
      }
      const rectOf = (id: string) => plan.workspace.spaces.find(space => space.id === id)!.rect!
      // Every Space on the path keeps its gap from what lies at its level.
      const levels: [string, Rect, Rect[]][] = [
        [outerSpaceId, outer, rootRects.map(item => item.rect)],
        ...(depth >= 1
          ? [['b', middle, inA.map(item => item.rect)] as [string, Rect, Rect[]]]
          : []),
        ...(depth === 2
          ? [['t', inner, inB.map(item => item.rect)] as [string, Rect, Rect[]]]
          : []),
      ]
      for (const [id, before, obstacles] of levels) {
        const after = rectOf(id)
        for (const obstacle of obstacles) {
          expectGapKept(before, after, obstacle, GAP, `round ${round}, Space ${id}`)
        }
      }
      // A side without a limit grew fully; a limited one got what it reports.
      for (const side of ['left', 'top', 'right', 'bottom'] as const) {
        const limit = plan.limitedBy!.find(item => item.side === side)
        expect(plan.grown![side]).toBe(limit ? limit.got : amount)
      }
      // Ancestors that moved are reported as rows; nothing else is.
      const moved = plan.workspace.spaces.filter(
        space =>
          space.id !== targetId &&
          JSON.stringify(space.rect) !==
            JSON.stringify(w.spaces.find(old => old.id === space.id)!.rect),
      )
      expect((plan.ancestorsGrown ?? []).map(row => row.id).sort()).toEqual(
        moved.map(space => space.id).sort(),
      )
    }
    expect(nestedRounds).toBeGreaterThan(200)
    expect(limitedRounds).toBeGreaterThan(50)
    // Child Spaces below the root are obstacles often enough to exercise the nested Space gap.
    expect(nestedSpaceObstacleRounds).toBeGreaterThan(100)
  })
})

/** Root Space P (0,0,1000,1000) holding child C (12,12,976,976); nothing else. */
function nestedFixture() {
  const w = moveFixture().workspace()
  const base = w.spaces[0]
  w.nodes = []
  w.spaces = [
    { ...base, id: 'p', name: 'P', nodeIds: [], rect: { x: 0, y: 0, width: 1000, height: 1000 } },
    {
      ...base,
      id: 'c',
      name: 'C',
      parentSpaceId: 'p',
      nodeIds: [],
      rect: { x: 12, y: 12, width: 976, height: 976 },
    },
  ]
  return w
}

describe('a nested grow says which ancestors grew along, and checks what it writes', () => {
  it('reports the parent that grew along as a row (review W2)', () => {
    const plan = planSpaceUpdate(nestedFixture(), { spaceId: 'c', grow: 300 })
    expect(plan.grown).toEqual({ left: 300, top: 300, right: 300, bottom: 300 })
    expect(plan.ancestorsGrown).toEqual([
      {
        id: 'p',
        name: 'P',
        from: { x: 0, y: 0, width: 1000, height: 1000 },
        to: { x: -300, y: -300, width: 1600, height: 1600 },
      },
    ])
  })

  it('measures an ancestor corner conflict along the side that reaches it (review W4)', () => {
    const w = nestedFixture()
    // Diagonal to P's top-right corner: 50 to the right of P, 60 above it.
    w.nodes = [{ ...note('corner', 1050, -260), title: 'Corner' }]
    const plan = planSpaceUpdate(w, { spaceId: 'c', grow: 200 })
    expect(plan.grown!.right).toBe(200)
    // Top stops 24 short of the corner note now in front of P's grown top edge.
    expect(plan.grown!.top).toBe(36)
    expect(plan.limitedBy).toEqual([
      {
        side: 'top',
        wanted: 200,
        got: 36,
        by: {
          kind: 'parent',
          id: 'p',
          name: 'P',
          by: { kind: 'node', id: 'corner', name: 'Corner', distance: 60 },
        },
      },
    ])
  })

  it('plans with the fit the write runs: a parent that must refit has no room (review W5)', () => {
    const w = nestedFixture()
    // P's own note sticks out of P: any write refits P to 1304, within the gap of S at 1310.
    w.nodes = [{ ...note('own', 980, 500), title: 'Own' }]
    w.spaces[0].nodeIds = ['own']
    w.spaces.push({
      ...w.spaces[0],
      id: 's',
      name: 'S',
      nodeIds: [],
      rect: { x: 1310, y: 0, width: 500, height: 500 },
    })
    const plan = planSpaceUpdate(w, { spaceId: 'c', grow: 50 })
    expect(plan.grown).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
    expect(plan.workspace.spaces).toEqual(w.spaces)
    expect(plan.ancestorsGrown).toBeUndefined()
    expect(plan.warnings).toEqual(['grow_limited'])
  })
})
