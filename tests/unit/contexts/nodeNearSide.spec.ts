// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { sideOfAnchor } from '../../../src/contexts/workspace/application/nodeControl/nodeNearSide'
import { concurrentNote, fixture } from './nodeControlNear.helpers'

const anchor = { x: 0, y: 0, width: 300, height: 200 }
const at = (x: number, y: number) => ({ x, y, width: 100, height: 100 })

describe('the side of its --near anchor a node landed on', () => {
  it.each([
    [at(324, 50), 'right'],
    [at(-124, 0), 'left'],
    [at(100, 224), 'below'],
    [at(0, -124), 'above'],
    [at(324, 224), 'below-right'],
    [at(-124, 224), 'below-left'],
    [at(324, -124), 'above-right'],
    [at(-124, -124), 'above-left'],
  ] as const)('%j → %s', (rect, side) => {
    expect(sideOfAnchor(anchor, rect)).toBe(side)
  })

  it('node create --near reports the anchor and the side, directly beside while a side is free', async () => {
    const f = fixture()
    const result = await f.run()
    expect(result.placement).toEqual({
      near: { id: 'reference', kind: 'node', name: f.state().workspaces[0].nodes[0].title },
      side: 'right',
      distance: 24,
    })
  })

  it('says where the node went when every side of the anchor is taken (SIM5-1)', async () => {
    const f = fixture()
    const w = f.state().workspaces[0]
    // The reference is at (3000,2000) 300x200; wide blockers fill each side well beyond it.
    const blocker = (id: string, x: number, y: number, width: number, height: number) => ({
      ...concurrentNote(id),
      position: { x, y },
      width,
      height,
    })
    w.nodes.push(
      blocker('east', 3324, 1500, 1500, 1200),
      blocker('west', 1200, 1500, 1776, 1200),
      blocker('south', 2900, 2224, 500, 1500),
      blocker('north', 2900, 1200, 500, 776),
    )
    w.spaces[0].nodeIds.push('east', 'west', 'south', 'north')
    const result = await f.run()
    const frame = result.node.frame
    const reference = { x: 3000, y: 2000, width: 300, height: 200 }
    expect(result.placement!.side).toBe(sideOfAnchor(reference, frame))
    // Not directly beside: the result says so (the CLI turns this into one notice).
    expect(result.placement!.distance).toBeGreaterThan(24)
  })
})
