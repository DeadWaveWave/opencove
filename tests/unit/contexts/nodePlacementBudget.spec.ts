// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fixture } from './nodeControlNear.helpers'
import { fullGrid } from './nodePlacementPushAway.helpers'

/**
 * The placement cost ceiling, by counted planner work (never wall-clock time): every growth-tier
 * evaluation and every push-away plan is counted.
 */
const counts = vi.hoisted(() => ({ tiers: 0, pushPlans: 0 }))

vi.mock('../../../src/contexts/workspace/domain/spaceExpandPushAway', async importOriginal => {
  const original =
    await importOriginal<
      typeof import('../../../src/contexts/workspace/domain/spaceExpandPushAway')
    >()
  return {
    ...original,
    expandSpaceToFitOwnedNodesAndPushAway: (
      ...args: Parameters<typeof original.expandSpaceToFitOwnedNodesAndPushAway>
    ) => {
      counts.pushPlans += 1
      return original.expandSpaceToFitOwnedNodesAndPushAway(...args)
    },
  }
})
vi.mock(
  '../../../src/contexts/workspace/application/nodeControl/nodeCreateSpaceGrowth',
  async importOriginal => {
    const original =
      await importOriginal<
        typeof import('../../../src/contexts/workspace/application/nodeControl/nodeCreateSpaceGrowth')
      >()
    return {
      ...original,
      spaceGrowthRanker: (...args: Parameters<typeof original.spaceGrowthRanker>) => {
        const rank = original.spaceGrowthRanker(...args)
        return (rect: Parameters<typeof rank>[0]) => {
          counts.tiers += 1
          return rank(rect)
        }
      },
    }
  },
)

/** A rows×cols grid of full Spaces; the create goes into the centre one, or next to its note. */
async function createInFullGrid(rows: number, cols: number, near: boolean) {
  const f = fixture()
  const w = f.state().workspaces[0]
  const grid = fullGrid(w.spaces[0], rows, cols)
  w.nodes = grid.nodes
  w.spaces = grid.spaces
  const centre = `r${Math.floor(rows / 2)}c${Math.floor(cols / 2)}`
  return f.run(
    near
      ? { near: { nodeId: `${centre}-note`, target: 'reference-container' }, projectId: 'project' }
      : { near: undefined, projectId: 'project', space: { kind: 'spaceId', spaceId: centre } },
  )
}

beforeEach(() => {
  counts.tiers = 0
  counts.pushPlans = 0
})

describe('automatic placement has a cost ceiling', () => {
  it('up to the limit it ranks and pushes as the canvas does', async () => {
    const result = await createInFullGrid(7, 8, false)
    expect(result.pushed!.length).toBeGreaterThan(0)
    expect(result.warnings).toBeUndefined()
    expect(counts.pushPlans).toBeGreaterThan(0)
    expect(counts.tiers).toBeGreaterThan(0)
  })

  it.each([false, true])(
    'beyond it (500 groups) it plans no push and ranks no slot, and warns (near: %s)',
    async near => {
      const result = await createInFullGrid(22, 23, near)
      expect(counts.pushPlans).toBe(0)
      expect(counts.tiers).toBe(0)
      expect(result.pushed).toEqual([])
      expect(result.warnings).toEqual(['space_overlap'])
    },
  )

  it('at the limit, one create stays within a bounded amount of planner work', async () => {
    // 14×14 = 196 groups: the most a single create plans. At most nine push-away candidates plus
    // the committed growth; `--near` ranks lazily, nearest slot first (3 tiers here, measured).
    await createInFullGrid(14, 14, true)
    expect(counts.pushPlans).toBeLessThanOrEqual(10)
    expect(counts.tiers).toBeLessThanOrEqual(1_000)
  })
})
