// @vitest-environment node
import { expect, it } from 'vitest'
import { moveNodesForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlMove'
import type {
  NodeControlNode,
  NodeControlSpace,
  NodeControlWorkspace,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { SPACE_MIN_SIZE } from '../../../src/contexts/workspace/domain/workspaceSpaceLayout'
import { fixture } from './nodeControlNear.helpers'
import {
  boxNote,
  comparablePushed,
  GAP,
  gridSpace,
  oracleBranch,
  oracleExpectedPushed,
  oracleNewViolations,
} from './nodePlacementPushAway.helpers'

/**
 * Automatic placement checked by an independent oracle (plain rectangle arithmetic in the
 * helpers): after every create or move the placed nodes overlap nothing, no node lies inside a
 * Space it does not belong to, every member lies inside its Space, sibling Spaces do not overlap,
 * and `pushed` is exactly the before/after position diff of the bystanders.
 */

type Rect = { x: number; y: number; width: number; height: number }

function random(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A grid of top-level Spaces (24 px apart) whose content is generated recursively: 1–3 members
 * (tiny 20×20 to filling) and, up to three levels deep, a child Space beside them. Some Spaces
 * have no stored rectangle. Loose nodes (some huge) sit right and below the grid.
 */
function generate(seed: number, template: NodeControlSpace) {
  const rand = random(seed)
  const nodes: NodeControlNode[] = []
  const spaces: NodeControlSpace[] = []
  const fill = (id: string, rect: Rect, depth: number, parent: string | null) => {
    // A rect-less Space is shown at least at the minimum size: only where that fits its cell, so
    // the generated layout starts valid.
    const fits = rect.width >= SPACE_MIN_SIZE.width && rect.height >= SPACE_MIN_SIZE.height
    const stored = depth > 0 || !fits || rand() >= 0.15
    const inner = {
      x: rect.x + GAP,
      y: rect.y + GAP,
      width: rect.width - 2 * GAP,
      height: rect.height - 2 * GAP,
    }
    const withChild = depth < 2 && inner.width > 420 && rand() < 0.5
    const memberArea = withChild ? { ...inner, width: Math.floor(inner.width / 3) } : inner
    const count = 1 + Math.floor(rand() * 3)
    const memberIds: string[] = []
    const slot = Math.floor((memberArea.height - (count - 1) * GAP) / count)
    const fitting = slot >= 20 ? count : 0
    for (let index = 0; index < fitting; index++) {
      const size = rand()
      const width =
        size < 0.3
          ? 20
          : size < 0.7
            ? memberArea.width
            : Math.max(20, Math.floor(memberArea.width / 2))
      const height = size < 0.3 ? 20 : slot
      const nodeId = `${id}-n${index}`
      nodes.push(
        boxNote(nodeId, { x: memberArea.x, y: memberArea.y + index * (slot + GAP), width, height }),
      )
      memberIds.push(nodeId)
    }
    spaces.push(gridSpace(template, id, stored ? rect : null, memberIds, parent))
    if (withChild) {
      const childRect = {
        x: memberArea.x + memberArea.width + GAP,
        y: inner.y,
        width: inner.width - memberArea.width - GAP,
        height: inner.height,
      }
      fill(`${id}-c`, childRect, depth + 1, id)
    }
  }
  const count = 2 + Math.floor(rand() * 8)
  const cols = Math.ceil(Math.sqrt(count))
  const rows = Math.ceil(count / cols)
  const widths = Array.from({ length: cols }, () => 500 + Math.round(rand() * 700))
  const heights = Array.from({ length: rows }, () => 300 + Math.round(rand() * 400))
  const xs = widths.map((_, i) => widths.slice(0, i).reduce((sum, w) => sum + w + GAP, 0))
  const ys = heights.map((_, i) => heights.slice(0, i).reduce((sum, h) => sum + h + GAP, 0))
  for (let index = 0; index < count; index++) {
    const row = Math.floor(index / cols)
    const col = index % cols
    fill(`s${index}`, { x: xs[col], y: ys[row], width: widths[col], height: heights[row] }, 0, null)
  }
  const right = xs[cols - 1] + widths[cols - 1] + GAP
  const bottom = ys[rows - 1] + heights[rows - 1] + GAP
  const loose = Math.floor(rand() * 4)
  for (let index = 0; index < loose; index++) {
    const huge = rand() < 0.3
    const width = huge ? 1600 : 20 + Math.round(rand() * 300)
    const height = huge ? 1100 : 20 + Math.round(rand() * 200)
    nodes.push(
      boxNote(
        `loose-${index}`,
        index % 2 === 0
          ? { x: right + index * 40, y: ys[Math.floor(rand() * rows)], width, height }
          : { x: xs[Math.floor(rand() * cols)], y: bottom + index * 40, width, height },
      ),
    )
  }
  return { rand, nodes, spaces }
}

type Outcome = { step: number; op: string; warnings: string[]; problems: string[] }

/** Six automatic operations: creates (some `--near`), single and multi-node moves. */
async function exercise(seed: number, steps = 6): Promise<Outcome[]> {
  const f = fixture()
  const w = f.state().workspaces[0]
  const { rand, nodes, spaces } = generate(seed, w.spaces[0])
  w.nodes = nodes
  w.spaces = spaces
  const pick = <T>(items: readonly T[]) => items[Math.floor(rand() * items.length)]
  const outcomes: Outcome[] = []
  for (let step = 0; step < steps; step++) {
    const before = structuredClone(f.state().workspaces[0]) as NodeControlWorkspace
    const spaceId = pick(before.spaces.map(space => space.id))
    const roll = rand()
    let op: string
    let placed: string[]
    let destination: string | null
    let warnings: string[]
    let pushed: Parameters<typeof comparablePushed>[0]
    if (roll < 0.55) {
      const near = rand() < 0.4 ? pick(before.nodes.map(node => node.id)) : null
      const kind = pick(['note', 'task', 'website'] as const)
      op = near ? `create ${kind} --near ${near}` : `create ${kind} --space ${spaceId}`
      const result = await f.run({
        near: near ? { nodeId: near, target: 'reference-container' } : undefined,
        kind,
        data: { requirement: 'Review', url: 'https://example.com' },
        projectId: 'project',
        ...(near ? {} : { space: { kind: 'spaceId' as const, spaceId } }),
      })
      placed = [result.node.id]
      destination = result.spaceId
      warnings = result.warnings ?? []
      pushed = result.pushed ?? []
    } else {
      const outside = before.nodes
        .map(node => node.id)
        .filter(id => !before.spaces.find(space => space.id === spaceId)!.nodeIds.includes(id))
      const count = roll < 0.8 ? 1 : 2
      placed = [...new Set(Array.from({ length: count }, () => pick(outside)))].filter(Boolean)
      if (!placed.length) {
        continue
      }
      op = `move ${placed.join(' ')} --to ${spaceId}`
      const result = await moveNodesForNodeControl({
        store: f.store,
        input: { nodeIds: placed, to: { kind: 'space', spaceId } },
        listMounts: async () => [],
      })
      destination = spaceId
      warnings = result.warnings
      pushed = result.pushed
    }
    const after = f.state().workspaces[0]
    const placedIds = new Set(placed)
    const problems: string[] = []
    const expected = oracleExpectedPushed(
      before,
      after,
      oracleBranch(after, destination),
      placedIds,
    )
    if (JSON.stringify(comparablePushed(pushed)) !== JSON.stringify(expected)) {
      problems.push(
        `pushed ${JSON.stringify(comparablePushed(pushed))} != diff ${JSON.stringify(expected)}`,
      )
    }
    if (!warnings.length) {
      problems.push(...oracleNewViolations(before, after, placedIds))
    }
    if (warnings.length || problems.length) {
      outcomes.push({ step, op, warnings, problems })
    }
  }
  return outcomes
}

// 400 seeds (1001–1400) pass; 60 run on every test run.
it.each(Array.from({ length: 60 }, (_, seed) => seed + 1001))(
  'nested, mixed-size layouts: placement is clean and pushed is the exact diff (seed %i)',
  async seed => {
    expect(await exercise(seed)).toEqual([])
  },
)
