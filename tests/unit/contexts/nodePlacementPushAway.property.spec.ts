// @vitest-environment node
import { expect, it } from 'vitest'
import { moveNodesForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlMove'
import type {
  NodeControlNode,
  NodeControlSpace,
  NodeControlWorkspace,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { fixture } from './nodeControlNear.helpers'
import {
  boxNote,
  comparablePushed,
  expectCleanPlacement,
  filling,
  GAP,
  gridSpace,
  oracleBranch,
  oracleExpectedPushed,
} from './nodePlacementPushAway.helpers'

/** Small deterministic PRNG (mulberry32) so a failing seed can be replayed. */
function random(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A tidy grid (24 px apart, like canvas arrange) of 2–12 Spaces with random fill. */
function generate(seed: number, template: NodeControlSpace) {
  const rand = random(seed)
  const count = 2 + Math.floor(rand() * 11)
  const cols = Math.ceil(Math.sqrt(count))
  const rows = Math.ceil(count / cols)
  const widths = Array.from({ length: cols }, () => 400 + Math.round(rand() * 400))
  const heights = Array.from({ length: rows }, () => 300 + Math.round(rand() * 300))
  const xs = widths.map((_, i) => widths.slice(0, i).reduce((sum, w) => sum + w + GAP, 0))
  const ys = heights.map((_, i) => heights.slice(0, i).reduce((sum, h) => sum + h + GAP, 0))
  const nodes: NodeControlNode[] = []
  const spaces: NodeControlSpace[] = []
  for (let index = 0; index < count; index++) {
    const row = Math.floor(index / cols),
      col = index % cols
    const rect = { x: xs[col], y: ys[row], width: widths[col], height: heights[row] }
    const id = `s${index}`
    const nested = rand() < 0.2
    const memberRect =
      rand() < 0.6
        ? filling(nested ? filling(rect) : rect)
        : { x: rect.x + GAP, y: rect.y + GAP, width: 200, height: 150 }
    if (nested) {
      nodes.push(boxNote(`${id}-c-note`, memberRect))
      spaces.push(gridSpace(template, id, rect, []))
      spaces.push(gridSpace(template, `${id}-c`, filling(rect), [`${id}-c-note`], id))
    } else {
      nodes.push(boxNote(`${id}-note`, memberRect))
      spaces.push(gridSpace(template, id, rand() < 0.15 ? null : rect, [`${id}-note`]))
    }
  }
  const right = xs[cols - 1] + widths[cols - 1] + GAP
  const bottom = ys[rows - 1] + heights[rows - 1] + GAP
  const loose = Math.floor(rand() * 4)
  for (let index = 0; index < loose; index++) {
    nodes.push(
      boxNote(
        `loose-${index}`,
        rand() < 0.5
          ? { x: right, y: ys[Math.floor(rand() * rows)], width: 240, height: 160 }
          : { x: xs[Math.floor(rand() * cols)], y: bottom, width: 240, height: 160 },
      ),
    )
  }
  return { rand, nodes, spaces }
}

/** Up to four automatic placements (three creates, one move); returns the first warning. */
async function placeOnGrid(seed: number, steps = 4) {
  const f = fixture()
  const w = f.state().workspaces[0]
  const { rand, nodes, spaces } = generate(seed, w.spaces[0])
  w.nodes = nodes
  w.spaces = spaces
  const pick = <T>(items: readonly T[]) => items[Math.floor(rand() * items.length)]
  for (let step = 0; step < steps; step++) {
    const before = structuredClone(f.state().workspaces[0]) as NodeControlWorkspace
    const spaceId = pick(before.spaces.map(space => space.id))
    let placed: string
    let warnings: string[] | undefined
    let pushed: Parameters<typeof comparablePushed>[0]
    if (step === 3) {
      placed = pick(
        before.nodes
          .map(node => node.id)
          .filter(id => !before.spaces.find(space => space.id === spaceId)!.nodeIds.includes(id)),
      )
      const moved = await moveNodesForNodeControl({
        store: f.store,
        input: { nodeIds: [placed], to: { kind: 'space', spaceId } },
      })
      warnings = moved.warnings.length ? moved.warnings : undefined
      pushed = moved.pushed
    } else {
      const result = await f.run({
        near: undefined,
        kind: pick(['note', 'task', 'website'] as const),
        data: { requirement: 'Review', url: 'https://example.com' },
        projectId: 'project',
        space: { kind: 'spaceId', spaceId },
      })
      placed = result.node.id
      warnings = result.warnings
      pushed = result.pushed ?? []
    }
    // Independent of the planner: `pushed` is the before/after diff of the bystanders.
    const after = f.state().workspaces[0]
    expect(comparablePushed(pushed)).toEqual(
      oracleExpectedPushed(before, after, oracleBranch(after, spaceId), new Set([placed])),
    )
    if (warnings) {
      return { step, warnings, before, after: f.state().workspaces[0], placed, spaceId }
    }
    expectCleanPlacement(before, f.state().workspaces[0], { nodeIds: [placed], spaceId })
  }
  return null
}

it.each(Array.from({ length: 40 }, (_, seed) => seed + 1))(
  'automatic placements on a random full grid leave no new overlap or cover (seed %i)',
  async seed => {
    expect(await placeOnGrid(seed)).toBeNull()
  },
)

// The shared planner pushes in chains and stops after a bounded number of rounds; a node much
// larger than its Space in a dense grid (here a 1044×724 website into a 423×448 Space) can leave a
// neighbour wedged against the pinned Space. The placement still succeeds, keeps membership, and
// reports what remains. 1 of 400 generated seeds does this today.
it('when push-away cannot clear a chain, the placement still lands and warns (seed 286)', async () => {
  const outcome = await placeOnGrid(286, 2)
  expect(outcome).toMatchObject({ step: 1, warnings: ['space_overlap'], spaceId: 's5' })
  const { after, placed, spaceId } = outcome!
  expect(after.spaces.find(space => space.id === spaceId)!.nodeIds).toContain(placed)
})
