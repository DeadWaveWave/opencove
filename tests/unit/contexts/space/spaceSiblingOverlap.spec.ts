// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  findNewSiblingSpaceOverlaps,
  rectsOverlap,
} from '../../../../src/contexts/space/application/spaceSiblingOverlap'

const rect = (x: number, y: number, width = 100, height = 100) => ({ x, y, width, height })

describe('findNewSiblingSpaceOverlaps', () => {
  it('reports a top-level pair that starts to overlap', () => {
    const before = [
      { id: 'b', rect: rect(0, 0) },
      { id: 'a', rect: rect(200, 0) },
    ]
    const after = [
      { id: 'b', rect: rect(0, 0, 250) },
      { id: 'a', rect: rect(200, 0) },
    ]
    expect(findNewSiblingSpaceOverlaps(before, after)).toEqual([
      { spaceId: 'a', otherSpaceId: 'b' },
    ])
  })

  it('ignores pairs that already overlapped, touching edges and missing rectangles', () => {
    const before = [
      { id: 'a', rect: rect(0, 0) },
      { id: 'b', rect: rect(50, 0) },
      { id: 'c', rect: null },
    ]
    const after = [
      { id: 'a', rect: rect(0, 0, 150) },
      { id: 'b', rect: rect(50, 0) },
      { id: 'c', rect: null },
      { id: 'd', rect: rect(150, 0) },
    ]
    expect(findNewSiblingSpaceOverlaps(before, after)).toEqual([])
    expect(rectsOverlap(rect(0, 0), rect(100, 0))).toBe(false)
  })

  it('treats parent/child containment and cousins as no sibling overlap', () => {
    const spaces = (childWidth: number) => [
      { id: 'parent', rect: rect(0, 0, 1000, 1000) },
      { id: 'child', parentSpaceId: 'parent', rect: rect(10, 10, childWidth) },
      { id: 'other', rect: rect(2000, 0) },
      { id: 'cousin', parentSpaceId: 'other', rect: rect(2010, 10, 10, 10) },
    ]
    expect(findNewSiblingSpaceOverlaps(spaces(100), spaces(900))).toEqual([])
  })

  it('reports nested siblings under the same parent', () => {
    const before = [
      { id: 'p', rect: rect(0, 0, 1000, 1000) },
      { id: 'x', parentSpaceId: 'p', rect: rect(10, 10) },
      { id: 'y', parentSpaceId: 'p', rect: rect(300, 10) },
    ]
    const after = before.map(space =>
      space.id === 'x' ? { ...space, rect: rect(10, 10, 400) } : space,
    )
    expect(findNewSiblingSpaceOverlaps(before, after)).toEqual([
      { spaceId: 'x', otherSpaceId: 'y' },
    ])
  })
})
