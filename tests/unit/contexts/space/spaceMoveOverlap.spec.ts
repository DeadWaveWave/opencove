import { expect, it } from 'vitest'
import { findNewSiblingSpaceOverlaps } from '../../../../src/contexts/space/application/spaceSiblingOverlap'

const rect = (x: number, y: number, width = 100, height = 100) => ({ x, y, width, height })

it('reports only sibling pairs that overlap after the change but not before', () => {
  const before = [
    { id: 'a', rect: rect(0, 0) },
    { id: 'b', rect: rect(200, 0) },
    { id: 'c', rect: rect(50, 50) },
  ]
  const after = [{ ...before[0], rect: rect(150, 0) }, before[1], before[2]]
  // a/c overlapped before and still do: not new. a/b is new.
  expect(findNewSiblingSpaceOverlaps(before, after)).toEqual([{ spaceId: 'a', otherSpaceId: 'b' }])
})

it('does not treat containment between a parent and its descendants as an overlap', () => {
  const before = [
    { id: 'parent', rect: rect(0, 0, 500, 500) },
    { id: 'child', parentSpaceId: 'parent', rect: rect(600, 0) },
  ]
  const after = [before[0], { ...before[1], rect: rect(10, 10) }]
  expect(findNewSiblingSpaceOverlaps(before, after)).toEqual([])
})

it('compares siblings by their parent after the change and ignores touching edges', () => {
  const before = [
    { id: 'outer', rect: rect(0, 0, 400, 400) },
    { id: 'moved', parentSpaceId: 'outer', rect: rect(10, 10) },
    { id: 'top', rect: rect(500, 0) },
  ]
  const unnested = [before[0], { ...before[1], parentSpaceId: null, rect: rect(450, 0) }, before[2]]
  expect(findNewSiblingSpaceOverlaps(before, unnested)).toEqual([
    { spaceId: 'moved', otherSpaceId: 'top' },
  ])
  const touching = [before[0], { ...before[1], parentSpaceId: null, rect: rect(400, 0) }, before[2]]
  expect(findNewSiblingSpaceOverlaps(before, touching)).toEqual([])
})
