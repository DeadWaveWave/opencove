// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { ManagedCanvasNodeKind } from '../../../src/shared/contracts/dto'
import {
  resolvePlacement,
  workspaceWithNode,
} from '../../../src/contexts/workspace/application/nodeControl/nodeCreatePlacement'
import type {
  NodeControlNode,
  NodeControlSpace,
  NodeControlWorkspace,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import {
  findNewlyCoveredNodes,
  findShownSiblingOverlaps,
} from '../../../src/contexts/workspace/application/nodeControl/nodeLayoutGuard'
import { spaceGrowthRanker } from '../../../src/contexts/workspace/application/nodeControl/nodeCreateSpaceGrowth'
import { nodeNearSpaceRects } from '../../../src/contexts/workspace/application/nodeControl/nodeNearSpaceRects'
import { isRectInsideRect } from '../../../src/contexts/space/application/spaceContainment'
import { isPositionAvailable } from '../../../src/contexts/workspace/domain/workspaceNodePlacement'
import { SPACE_NODE_PADDING } from '../../../src/contexts/workspace/domain/workspaceSpaceLayout'

type Rect = { x: number; y: number; width: number; height: number }

const GAP = SPACE_NODE_PADDING

function node(id: string, rect: Rect, kind: ManagedCanvasNodeKind = 'note'): NodeControlNode {
  return {
    id,
    kind,
    title: id,
    position: { x: rect.x, y: rect.y },
    width: rect.width,
    height: rect.height,
  } as NodeControlNode
}

function space(id: string, rect: Rect, nodeIds: string[] = []): NodeControlSpace {
  return { id, name: id, nodeIds, rect, parentSpaceId: null } as unknown as NodeControlSpace
}

function workspace(nodes: NodeControlNode[], spaces: NodeControlSpace[]) {
  return { id: 'project', path: '/repo', nodes, spaces } as unknown as NodeControlWorkspace
}

const frameOf = (item: NodeControlNode): Rect => ({
  ...item.position,
  width: item.width,
  height: item.height,
})

/** Gap between two disjoint rectangles along the axis that separates them (0 when touching). */
function separation(a: Rect, b: Rect) {
  const dx = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), 0)
  const dy = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height), 0)
  return Math.max(dx, dy)
}

/** Places one node automatically and commits it the way node create does. */
function create(w: NodeControlWorkspace, spaceId: string, kind: ManagedCanvasNodeKind, id: string) {
  const target = w.spaces.find(item => item.id === spaceId)!
  const placed = resolvePlacement({ workspace: w, space: target, kind, bucket: 'regular' })
  const created = node(id, { ...placed.placement, ...placed.size }, kind)
  const next = workspaceWithNode(w, created, spaceId, false, true)
  // I1: no new overlap, no newly covered node, members inside their Space.
  expect(findShownSiblingOverlaps(w, next)).toEqual([])
  expect(findNewlyCoveredNodes(w, next)).toEqual([])
  const grown = next.spaces.find(item => item.id === spaceId)!
  for (const member of grown.nodeIds) {
    expect(isRectInsideRect(frameOf(next.nodes.find(n => n.id === member)!), grown.rect!)).toBe(
      true,
    )
  }
  for (const other of w.nodes) {
    const rect = { ...placed.placement, ...placed.size }
    const o = frameOf(other)
    expect(
      rect.x < o.x + o.width &&
        rect.x + rect.width > o.x &&
        rect.y < o.y + o.height &&
        rect.y + rect.height > o.y,
      `${id} overlaps ${other.id}`,
    ).toBe(false)
  }
  return { next, rect: { ...placed.placement, ...placed.size }, created }
}

/** Main and, 36 px to its left, Review with a note and a task in its left column. */
function reviewBesideMain(reviewNodes = true) {
  const members = reviewNodes
    ? [
        node('note', { x: -858, y: -362, width: 252, height: 172 }),
        node('task', { x: -858, y: -170, width: 252, height: 356 }, 'task'),
      ]
    : []
  return workspace(
    [node('main-note', { x: -258, y: -362, width: 252, height: 172 }), ...members],
    [
      space('main', { x: -282, y: -386, width: 1128, height: 772 }, ['main-note']),
      space(
        'review',
        { x: -882, y: -386, width: 564, height: 772 },
        members.map(item => item.id),
      ),
    ],
  )
}

const aspect = (rect: Rect) => rect.width / rect.height

describe('automatic placement keeps a Space compact (no empty band) and balanced', () => {
  it('scenario A: a website that does not fit lands touching Review, Main untouched', () => {
    const before = reviewBesideMain()
    const { next, rect } = create(before, 'review', 'website', 'site')
    const oldBox = before.spaces[1].rect!
    expect(separation(rect, oldBox)).toBeLessThanOrEqual(GAP)
    expect(next.spaces[0].rect).toEqual(before.spaces[0].rect)
    expect(next.nodes.find(item => item.id === 'main-note')!.position).toEqual({
      x: -258,
      y: -362,
    })
  })

  it('scenario B: twelve notes into an empty Review grow it into columns, Main is not pushed', () => {
    let w = reviewBesideMain(false)
    for (let index = 0; index < 12; index++) {
      w = create(w, 'review', 'note', `n${index}`).next
    }
    const review = w.spaces.find(item => item.id === 'review')!
    const columns = new Set(
      review.nodeIds.map(id => w.nodes.find(item => item.id === id)!.position.x),
    )
    expect(columns.size).toBeGreaterThanOrEqual(3)
    expect(aspect(review.rect!)).toBeGreaterThanOrEqual(1 / 2.5)
    expect(aspect(review.rect!)).toBeLessThanOrEqual(3)
    expect(w.spaces.find(item => item.id === 'main')!.rect).toEqual(
      reviewBesideMain(false).spaces[0].rect,
    )
  })

  it.each([
    ['portrait', { x: 0, y: 0, width: 564, height: 420 }],
    ['square', { x: 0, y: 0, width: 600, height: 600 }],
    ['wide', { x: 0, y: 0, width: 900, height: 300 }],
  ])(
    'I3: 4 to 24 equal notes into an empty %s Space with a neighbour on its right stay balanced',
    (_name, rect) => {
      let w = workspace(
        [],
        [
          space('target', rect),
          space('neighbour', {
            x: rect.x + rect.width + GAP,
            y: rect.y - 400,
            width: 600,
            height: 2000,
          }),
        ],
      )
      for (let count = 1; count <= 24; count++) {
        w = create(w, 'target', 'note', `n${count}`).next
        const target = w.spaces.find(item => item.id === 'target')!
        const members = target.nodeIds.map(id => w.nodes.find(item => item.id === id)!)
        if (count >= 6) {
          expect(aspect(target.rect!), `${count} notes`).toBeGreaterThanOrEqual(1 / 2.5)
          expect(aspect(target.rect!), `${count} notes`).toBeLessThanOrEqual(3)
        }
        if (count >= 4) {
          expect(
            new Set(members.map(item => item.position.x)).size,
            `${count} notes`,
          ).toBeGreaterThan(1)
        }
        expect(w.spaces.find(item => item.id === 'neighbour')!.rect!.x).toBe(
          rect.x + rect.width + GAP,
        )
      }
    },
  )
})

/** Small deterministic PRNG (mulberry32). */
function random(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Whether some free slot touching `box` (distance = the gap) has safe growth. */
function touchingSafeSlotExists(
  w: NodeControlWorkspace,
  spaceId: string,
  size: { width: number; height: number },
) {
  const box = w.spaces.find(item => item.id === spaceId)!.rect!
  const tier = spaceGrowthRanker(w, spaceId, nodeNearSpaceRects(w))
  const nodes = w.nodes.map(item => ({
    id: item.id,
    position: item.position,
    data: { width: item.width, height: item.height },
  }))
  const obstacles = w.spaces
    .filter(item => item.id !== spaceId && item.rect)
    .map(item => ({
      left: item.rect!.x - GAP,
      top: item.rect!.y - GAP,
      right: item.rect!.x + item.rect!.width + GAP,
      bottom: item.rect!.y + item.rect!.height + GAP,
    }))
  const candidates: { x: number; y: number }[] = []
  for (let x = box.x - size.width; x <= box.x + box.width; x += 12) {
    candidates.push({ x, y: box.y + box.height + GAP }, { x, y: box.y - size.height - GAP })
  }
  for (let y = box.y - size.height; y <= box.y + box.height; y += 12) {
    candidates.push({ x: box.x + box.width + GAP, y }, { x: box.x - size.width - GAP, y })
  }
  return candidates.some(
    point =>
      isPositionAvailable(point, size, nodes, undefined, obstacles) &&
      tier({ ...point, ...size }) < 2,
  )
}

it.each(Array.from({ length: 30 }, (_, seed) => seed + 1))(
  'I2: a node that leaves the Space touches the old box when a touching safe slot existed (seed %i)',
  seed => {
    const rand = random(seed)
    const target = {
      x: 0,
      y: 0,
      width: 400 + Math.round(rand() * 400),
      height: 300 + Math.round(rand() * 400),
    }
    const nodes = [
      node('fill', {
        x: GAP,
        y: GAP,
        width: target.width - 2 * GAP,
        height: target.height - 2 * GAP,
      }),
    ]
    const spaces = [space('target', target, ['fill'])]
    const sides = [
      { x: target.width + GAP + 12, y: -200 + Math.round(rand() * 200) },
      { x: -700 - Math.round(rand() * 200), y: -100 },
      { x: -100 + Math.round(rand() * 200), y: target.height + GAP + 12 },
    ]
    sides.forEach((origin, index) => {
      if (rand() < 0.6) {
        spaces.push(
          space(`n${index}`, {
            ...origin,
            width: 500 + Math.round(rand() * 300),
            height: 400 + Math.round(rand() * 300),
          }),
        )
      }
    })
    const before = workspace(nodes, spaces)
    const kind = (['note', 'task', 'website'] as const)[Math.floor(rand() * 3)]
    const { rect } = create(before, 'target', kind, 'new')
    if (!isRectInsideRect(rect, target) && touchingSafeSlotExists(before, 'target', rect)) {
      expect(separation(rect, target), JSON.stringify({ rect, spaces })).toBeLessThanOrEqual(GAP)
    }
  },
)
