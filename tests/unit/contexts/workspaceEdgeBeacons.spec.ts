import { describe, expect, it } from 'vitest'
import {
  EDGE_BEACON_LIMIT,
  EDGE_BEACON_SIZE,
  resolveEdgeBeacons,
  type ScreenRect,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/edgeBeacons'

const viewport = { width: 1000, height: 600 }
const window = (id: string, x: number, y: number) => ({
  id,
  title: id,
  rect: { x, y, width: 200, height: 120 },
})
const room = ({ x, y }: { x: number; y: number }): ScreenRect => ({
  x: x - EDGE_BEACON_SIZE.width / 2,
  y: y - EDGE_BEACON_SIZE.height / 2,
  ...EDGE_BEACON_SIZE,
})
const overlaps = (left: ScreenRect, right: ScreenRect): boolean =>
  left.x < right.x + right.width &&
  right.x < left.x + left.width &&
  left.y < right.y + right.height &&
  right.y < left.y + left.height

describe('edge beacons', () => {
  it('points at waiting windows that are entirely out of view, and ignores visible ones', () => {
    const { beacons, overflow } = resolveEdgeBeacons(
      [window('right', 1600, 240), window('visible', 300, 200), window('edge', 950, 200)],
      viewport,
    )
    expect(beacons).toEqual([{ id: 'right', title: 'right', side: 'right', x: 868, y: 300 }])
    expect(overflow).toBeNull()
  })

  it('places each beacon where the line from the centre to the window meets the edge', () => {
    const { beacons } = resolveEdgeBeacons(
      [window('above', 400, -900), window('left', -2000, 240), window('corner', 3000, 3000)],
      viewport,
    )
    const byId = Object.fromEntries(beacons.map(beacon => [beacon.id, beacon]))
    expect(byId.above).toMatchObject({ side: 'top', x: 500, y: 26 })
    expect(byId.left).toMatchObject({ side: 'left', x: 132, y: 300 })
    expect(byId.corner).toMatchObject({ side: 'bottom', y: 574 })
    expect(byId.corner!.x).toBeGreaterThan(700)
  })

  it('shows the three nearest and folds the rest into +N', () => {
    const windows = Array.from({ length: 6 }, (_, index) =>
      window(`w${index}`, 1200 + index * 400, 240),
    )
    const { beacons, overflow } = resolveEdgeBeacons(windows, viewport)
    expect(beacons).toHaveLength(EDGE_BEACON_LIMIT)
    expect(beacons.map(beacon => beacon.id)).toEqual(['w0', 'w1', 'w2'])
    expect(overflow).toMatchObject({ count: 3, ids: ['w3', 'w4', 'w5'] })
  })

  it('never puts two beacons, or a beacon and a floating control, on the same spot', () => {
    const occupied = [
      { x: 340, y: 540, width: 320, height: 44 },
      { x: 780, y: 400, width: 204, height: 184 },
    ]
    for (const [x, y] of [
      [2000, 240],
      [400, 3000],
      [2000, 1500],
      [400, -3000],
    ] as const) {
      const windows = Array.from({ length: 8 }, (_, index) =>
        window(`w${index}`, x + index, y + index),
      )
      const { beacons, overflow } = resolveEdgeBeacons(windows, viewport, occupied)
      const rooms = [...beacons, ...(overflow ? [overflow] : [])].map(room)
      expect(beacons).toHaveLength(EDGE_BEACON_LIMIT)
      rooms.forEach((rect, index) => {
        expect(rect.y).toBeGreaterThanOrEqual(0)
        expect(rect.y + rect.height).toBeLessThanOrEqual(viewport.height)
        expect([...rooms.slice(index + 1), ...occupied].some(other => overlaps(rect, other))).toBe(
          false,
        )
      })
    }
  })

  it('folds what finds no room, and draws nothing when nothing fits', () => {
    const windows = Array.from({ length: 5 }, (_, index) => window(`w${index}`, 1200 + index, 0))
    const low = resolveEdgeBeacons(windows, { width: 1000, height: 80 })
    expect(low.beacons.length).toBeLessThan(EDGE_BEACON_LIMIT)
    expect(
      resolveEdgeBeacons(windows, viewport, [{ x: 0, y: 0, width: 1000, height: 600 }]),
    ).toEqual({ beacons: [], overflow: null })
  })

  it('shows nothing when no waiting window is out of view', () => {
    expect(resolveEdgeBeacons([window('a', 100, 100)], viewport)).toEqual({
      beacons: [],
      overflow: null,
    })
  })
})
