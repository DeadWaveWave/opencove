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

describe('a grow never overlaps what it must stay clear of (seeded property)', () => {
  it('holds for random neighbours around a Space', () => {
    let seed = 7
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let round = 0; round < 300; round += 1) {
      const w = besideFixture()
      w.spaces = [w.spaces[1]]
      const space = w.spaces[0].rect!
      w.nodes = Array.from({ length: 1 + Math.floor(random() * 6) }, (_, index) =>
        note(`n${index}`, 600 + random() * 1800, -900 + random() * 2200),
      ).filter(node => !rectsOverlap(space, { ...node.position, width: 300, height: 200 }))
      const amount = 50 + Math.floor(random() * 600)
      const plan = planSpaceGrow(w, 'research', amount, false)
      for (const node of w.nodes) {
        expect(
          rectsOverlap(plan.frame, { ...node.position, width: node.width, height: node.height }),
        ).toBe(false)
      }
      for (const limit of plan.limitedBy) {
        expect(limit.got).toBeLessThan(amount)
        expect(plan.grown[limit.side]).toBe(limit.got)
      }
      // A side without a limit grew fully.
      for (const side of ['left', 'top', 'right', 'bottom'] as const) {
        if (!plan.limitedBy.some(item => item.side === side)) {
          expect(plan.grown[side]).toBe(amount)
        }
      }
    }
  })
})
