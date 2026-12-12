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
  findShownSiblingOverlaps,
  guardNodeLayout,
} from '../../../src/contexts/workspace/application/nodeControl/nodeLayoutGuard'
import { isRectInsideRect } from '../../../src/contexts/space/application/spaceContainment'
import { planPluginWindowOpen } from '../../../src/contexts/workspace/application/nodeControl/pluginWindows'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { PluginManifest } from '../../../src/contexts/plugins/domain/pluginTypes'

type Rect = { x: number; y: number; width: number; height: number }

function intersects(a: Rect, b: Rect) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

function node(id: string, x: number, y: number, width = 240, height = 200): NodeControlNode {
  return { id, kind: 'note', title: id, position: { x, y }, width, height } as NodeControlNode
}

function space(id: string, rect: Rect, nodeIds: string[] = []): NodeControlSpace {
  return { id, name: id, nodeIds, rect, parentSpaceId: null } as unknown as NodeControlSpace
}

function workspace(nodes: NodeControlNode[], spaces: NodeControlSpace[]) {
  return { id: 'project', path: '/repo', nodes, spaces } as unknown as NodeControlWorkspace
}

/** Places one node automatically and commits it the way node create does. */
function create(w: NodeControlWorkspace, spaceId: string, kind: ManagedCanvasNodeKind, id: string) {
  const target = w.spaces.find(item => item.id === spaceId)!
  const placed = resolvePlacement({ workspace: w, space: target, kind, bucket: 'regular' })
  const created = { ...node(id, 0, 0), kind, position: placed.placement, ...placed.size }
  const next = workspaceWithNode(w, created as NodeControlNode, spaceId, false, true)
  return {
    next,
    rect: { ...placed.placement, ...placed.size },
    warnings: guardNodeLayout({ before: w, after: next, explicit: false }),
  }
}

/** Main and, 36 px to its left, a full Review (the usability-lab repro). */
function mainAndReview() {
  return workspace(
    [node('main-note', -258, -362), node('review-a', -858, -362), node('review-b', -858, 100)],
    [
      space('main', { x: -282, y: -386, width: 1128, height: 772 }, ['main-note']),
      space('review', { x: -882, y: -386, width: 564, height: 772 }, ['review-a', 'review-b']),
    ],
  )
}

describe('automatic placement never grows a Space over its sibling', () => {
  it('places a terminal that no longer fits in Review below or left of it, not above Main', () => {
    const before = mainAndReview()
    const { next, rect, warnings } = create(before, 'review', 'terminal', 'terminal-1')
    const review = next.spaces.find(item => item.id === 'review')!.rect!
    const main = next.spaces.find(item => item.id === 'main')!.rect!
    expect(intersects(review, main)).toBe(false)
    expect(main).toEqual(before.spaces[0].rect)
    expect(isRectInsideRect(rect, review)).toBe(true)
    expect(findShownSiblingOverlaps(before, next)).toEqual([])
    expect(warnings).toEqual([])
    // The Space stays compact: it grows on the side with room, not across Main.
    expect(review.x + review.width).toBeLessThan(main.x)
  })

  it('does not grow a Space over a node on the root canvas', () => {
    const before = workspace(
      [node('inside', 24, 24, 552, 352), node('loose', 700, 380, 200, 100)],
      [space('review', { x: 0, y: 0, width: 600, height: 400 }, ['inside'])],
    )
    const { next, rect } = create(before, 'review', 'note', 'note-1')
    expect(intersects(next.spaces[0].rect!, { x: 700, y: 380, width: 200, height: 100 })).toBe(
      false,
    )
    expect(isRectInsideRect(rect, next.spaces[0].rect!)).toBe(true)
  })

  it("does not grow a child Space over its parent's own member nodes", () => {
    // Parent holds Child and, right beside it, a note that belongs to Parent itself.
    let w = workspace(
      [node('child-full', 124, 124, 552, 352), node('parent-note', 740, 100, 240, 200)],
      [
        space('parent', { x: 0, y: 0, width: 1400, height: 1400 }, ['parent-note']),
        {
          ...space('child', { x: 100, y: 100, width: 600, height: 400 }, ['child-full']),
          parentSpaceId: 'parent',
        } as NodeControlSpace,
      ],
    )
    const noteRect = { x: 740, y: 100, width: 240, height: 200 }
    for (let step = 0; step < 4; step++) {
      w = create(w, 'child', step % 2 ? 'task' : 'note', `child-${step}`).next
      const child = w.spaces.find(item => item.id === 'child')!.rect!
      expect(intersects(child, noteRect), `step ${step}: ${JSON.stringify(child)}`).toBe(false)
      for (const nodeId of w.spaces.find(item => item.id === 'child')!.nodeIds) {
        const member = w.nodes.find(item => item.id === nodeId)!
        expect(
          isRectInsideRect(
            { ...member.position, width: member.width, height: member.height },
            child,
          ),
        ).toBe(true)
      }
    }
  })

  it('keeps sibling Spaces apart over 40 mixed automatic creates', () => {
    const kinds: ManagedCanvasNodeKind[] = ['note', 'terminal', 'task', 'website', 'agent']
    const ids = ['left', 'middle', 'right']
    // 40 px apart and wide enough that even a website window can grow the middle one downward.
    let w = workspace(
      [],
      ids.map((id, index) => space(id, { x: index * 1240, y: 0, width: 1200, height: 500 })),
    )
    for (let step = 0; step < 40; step++) {
      const spaceId = ids[(step * 7 + Math.floor(step / 3)) % 3]
      w = create(w, spaceId, kinds[step % kinds.length], `node-${step}`).next
      for (const [index, a] of w.spaces.entries()) {
        for (const b of w.spaces.slice(index + 1)) {
          expect(intersects(a.rect!, b.rect!), `step ${step}: ${a.id} / ${b.id}`).toBe(false)
        }
        for (const nodeId of a.nodeIds) {
          const member = w.nodes.find(item => item.id === nodeId)!
          const memberRect = { ...member.position, width: member.width, height: member.height }
          expect(isRectInsideRect(memberRect, a.rect!), `step ${step}: ${nodeId}`).toBe(true)
        }
      }
    }
    expect(w.nodes).toHaveLength(40)
  })

  it('places the node in a boxed-in Space and pushes the neighbour aside', () => {
    const before = workspace(
      [node('inside', 24, 24, 552, 352)],
      [
        space('boxed', { x: 0, y: 0, width: 600, height: 400 }, ['inside']),
        space('top', { x: -1000, y: -600, width: 2600, height: 560 }),
        space('bottom', { x: -1000, y: 440, width: 2600, height: 600 }),
        space('left', { x: -1000, y: 0, width: 960, height: 400 }),
        space('right', { x: 640, y: 0, width: 960, height: 400 }),
      ],
    )
    const { next, rect, warnings } = create(before, 'boxed', 'note', 'note-1')
    expect(next.spaces[0].nodeIds).toContain('note-1')
    expect(isRectInsideRect(rect, next.spaces[0].rect!)).toBe(true)
    // Grown beside its content, never across the canvas: the cheapest side moves one neighbour.
    expect(rect.x).toBeLessThan(640)
    expect(
      next.spaces
        .filter(
          (moved, i) =>
            moved.rect!.y !== before.spaces[i].rect!.y ||
            moved.rect!.x !== before.spaces[i].rect!.x,
        )
        .map(moved => moved.id),
    ).toHaveLength(1)
    expect(warnings).toEqual([])
  })

  it('opens a plugin window in a full Space without growing it over its sibling', () => {
    const plugin = {
      id: 'sample',
      displayName: 'Sample',
      nodeKinds: ['sample'],
      view: { entry: 'index.html', instances: 'multiple', width: 440, height: 320 },
    } as PluginManifest
    const project = mainAndReview()
    // Spaces right below and far above Review: the plugin searches upward first, and the first
    // free slot there (above Above) would stretch Review across Above; the left is open canvas.
    project.spaces.push(
      space('below', { x: -882, y: 422, width: 564, height: 400 }),
      space('above', { x: -1500, y: -1000, width: 1200, height: 578 }),
    )
    const state = {
      formatVersion: 1,
      settings: {},
      workspaces: [project],
    } as unknown as NodeControlAppState
    const opened = planPluginWindowOpen(
      state,
      plugin,
      { pluginId: 'sample', projectId: 'project', spaceId: 'review' },
      '2026-09-30T00:00:00Z',
      () => 'plugin-window',
    )
    const after = opened.state.workspaces[0]
    expect(after.spaces.find(item => item.id === 'review')!.nodeIds).toContain('plugin-window')
    expect(findShownSiblingOverlaps(project, after)).toEqual([])
  })
})
