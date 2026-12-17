import type { Node } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import type { TerminalNodeData, WorkspaceSpaceRect, WorkspaceSpaceState } from '../types'
import { getCollapsedNodeSize, type CollapsedIds } from './canvasCollapse'
import { resolveCollapsedCardOverlaps } from './resolveCollapsedCardOverlaps'

const CARD = getCollapsedNodeSize()

function node(id: string, x: number, y: number, size = { width: 460, height: 300 }) {
  return {
    id,
    position: { x, y },
    data: {
      sessionId: `session-${id}`,
      title: id,
      kind: 'note',
      ...size,
      status: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      agent: null,
      task: null,
      note: null,
      image: null,
      document: null,
      website: null,
    },
  } as Node<TerminalNodeData>
}

function space(
  id: string,
  rect: WorkspaceSpaceRect,
  nodeIds: string[],
  parentSpaceId: string | null = null,
): WorkspaceSpaceState {
  return {
    id,
    name: id,
    parentSpaceId,
    nodeIds,
    rect,
    labelColor: null,
    directoryPath: '/project',
    targetMountId: null,
  }
}

const collapsed = (...ids: string[]): CollapsedIds =>
  Object.fromEntries(ids.map(id => [id, true as const]))

const boxOf = (item: Node<TerminalNodeData>, ids: CollapsedIds) => ({
  ...item.position,
  ...(ids[item.id] ? CARD : { width: item.data.width, height: item.data.height }),
})

function expectNoOverlap(nodes: Node<TerminalNodeData>[], ids: CollapsedIds) {
  for (const a of nodes) {
    for (const b of nodes) {
      if (a.id >= b.id) {
        continue
      }
      const p = boxOf(a, ids)
      const q = boxOf(b, ids)
      const hit =
        p.x < q.x + q.width && p.x + p.width > q.x && p.y < q.y + q.height && p.y + p.height > q.y
      expect(hit, `${a.id} overlaps ${b.id}`).toBe(false)
    }
  }
}

function expectInside(inner: WorkspaceSpaceRect, outer: WorkspaceSpaceRect) {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x)
  expect(inner.y).toBeGreaterThanOrEqual(outer.y)
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width)
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height)
}

/** A Space arranged for the 112×96 desktop icons, four to a row at a 128px pitch. */
function legacyIconSpace() {
  const ids = Array.from({ length: 7 }, (_, index) => `icon-${index}`)
  const nodes = ids.map((id, index) =>
    node(id, 124 + (index % 4) * 128, 124 + Math.floor(index / 4) * 112),
  )
  return {
    ids,
    nodes,
    spaces: [space('space', { x: 100, y: 100, width: 560, height: 260 }, ids)],
  }
}

describe('resolveCollapsedCardOverlaps', () => {
  it('lays an old icon grid out again as cards, in reading order, inside its Space', () => {
    const { ids, nodes, spaces } = legacyIconSpace()
    const state = collapsed(...ids)
    const result = resolveCollapsedCardOverlaps(nodes, spaces, state)
    expect(result).not.toBeNull()
    expectNoOverlap(result!.nodes, state)
    const frame = result!.spaces[0]!.rect!
    for (const item of result!.nodes) {
      expectInside(boxOf(item, state), frame)
    }
    // Seven cards take two columns, a little wider than the frame held; the reading order of the
    // icons is the order of the cards.
    expect(result!.nodes.map(item => item.position)).toEqual(
      ids.map((_, index) => ({
        x: 124 + (index % 2) * (CARD.width + 16),
        y: 124 + Math.floor(index / 2) * (CARD.height + 16),
      })),
    )
    expect(frame.width).toBe(2 * CARD.width + 16 + 2 * 24)
    expect(frame.height).toBeGreaterThan(260)
  })

  it('writes nothing the second time, nor for cards that already sit apart', () => {
    const { ids, nodes, spaces } = legacyIconSpace()
    const state = collapsed(...ids)
    const repaired = resolveCollapsedCardOverlaps(nodes, spaces, state)!
    expect(resolveCollapsedCardOverlaps(repaired.nodes, repaired.spaces, state)).toBeNull()
    expect(
      resolveCollapsedCardOverlaps(
        [node('a', 0, 0), node('b', CARD.width + 4, 0), node('c', 0, CARD.height)],
        [],
        collapsed('a', 'b', 'c'),
      ),
    ).toBeNull()
  })

  it('never moves a window, and skips the slots that windows, Spaces and other cards take', () => {
    const nodes = [
      node('a', 0, 0),
      node('b', 120, 0),
      node('c', 240, 0),
      // Where the second row of the repaired group would start.
      node('window', 0, CARD.height + 16, { width: 300, height: 200 }),
      // A card on its own, clear of the group: it keeps its place.
      node('alone', 1200, 0),
    ]
    const spaces = [space('top', { x: 600, y: 0, width: 400, height: 300 }, [])]
    const state = collapsed('a', 'b', 'c', 'alone')
    const result = resolveCollapsedCardOverlaps(nodes, spaces, state)!
    expectNoOverlap(result.nodes, state)
    const byId = new Map(result.nodes.map(item => [item.id, item]))
    expect(byId.get('window')).toBe(nodes[3])
    expect(byId.get('alone')).toBe(nodes[4])
    expect(byId.get('a')!.position).toEqual({ x: 0, y: 0 })
    for (const id of ['a', 'b', 'c']) {
      const box = boxOf(byId.get(id)!, state)
      const top = spaces[0]!.rect!
      expect(box.x + box.width <= top.x || box.x >= top.x + top.width).toBe(true)
    }
    expect(result.spaces).toBe(spaces)
  })

  it('grows the owning Space and its ancestors to hold the cards it moved', () => {
    const ids = ['a', 'b', 'c']
    const nodes = ids.map((id, index) => node(id, 224 + index * 60, 224))
    const spaces = [
      space('outer', { x: 100, y: 100, width: 600, height: 300 }, []),
      space('inner', { x: 200, y: 200, width: 300, height: 140 }, ids, 'outer'),
    ]
    const state = collapsed(...ids)
    const result = resolveCollapsedCardOverlaps(nodes, spaces, state)!
    expectNoOverlap(result.nodes, state)
    const [outer, inner] = result.spaces.map(item => item.rect!)
    for (const item of result.nodes) {
      expectInside(boxOf(item, state), inner!)
    }
    expectInside(inner!, outer!)
    expect(inner!.height).toBeGreaterThan(140)
  })

  it('leaves hidden and expanded windows out of the cards it repairs', () => {
    const hidden = { ...node('hidden', 10, 0), hidden: true }
    expect(
      resolveCollapsedCardOverlaps([node('card', 0, 0), hidden, node('open', 20, 0)], [], {
        ...collapsed('card', 'hidden'),
      }),
    ).toBeNull()
  })
})
