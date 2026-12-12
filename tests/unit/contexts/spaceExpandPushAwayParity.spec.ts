// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  resolvePlacement,
  workspaceWithNode,
} from '../../../src/contexts/workspace/application/nodeControl/nodeCreatePlacement'
import type {
  NodeControlSpace,
  NodeControlWorkspace,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { expandSpaceToFitOwnedNodesAndPushAway as domainExpand } from '../../../src/contexts/workspace/domain/spaceExpandPushAway'
import * as domainTree from '../../../src/contexts/workspace/domain/spaceTreeLayout'
import { expandSpaceToFitOwnedNodesAndPushAway as rendererExpand } from '../../../src/contexts/workspace/presentation/renderer/utils/spaceAutoResize'
import * as rendererTree from '../../../src/contexts/workspace/presentation/renderer/utils/spaceTreeLayout'
import { boxNote, cell, filling, fullGrid, gridSpace } from './nodePlacementPushAway.helpers'

const template = {
  id: 'template',
  name: 'template',
  directoryPath: '/repo',
  targetMountId: null,
  labelColor: null,
  nodeIds: [],
  rect: null,
} as NodeControlSpace

function workspace(parts: Pick<NodeControlWorkspace, 'nodes' | 'spaces'>): NodeControlWorkspace {
  return { id: 'project', path: '/repo', ...parts } as NodeControlWorkspace
}

/**
 * The Worker: automatic placement, then insertion with push-away. The app: the same node dropped
 * at the same position into the Space, then `expandSpaceToFitOwnedNodesAndPushAway` with gap 0, as
 * the canvas does after creating a window in a Space (useInteractions.spaceAssignment).
 */
function bothSides(before: NodeControlWorkspace, spaceId: string) {
  const space = before.spaces.find(item => item.id === spaceId)!
  const { placement, size } = resolvePlacement({
    workspace: before,
    space,
    kind: 'note',
    bucket: 'regular',
  })
  const node = boxNote('new', { ...placement, ...size })
  const worker = workspaceWithNode(before, node, spaceId, false, true)
  const nodes = [...before.nodes, node]
  const app = rendererExpand({
    targetSpaceId: spaceId,
    spaces: before.spaces.map(item =>
      item.id === spaceId ? { ...item, nodeIds: [...item.nodeIds, node.id] } : item,
    ),
    nodeRects: nodes.map(item => ({
      id: item.id,
      rect: { ...item.position, width: item.width, height: item.height },
    })),
    gap: 0,
  })
  const appNodes = new Map(
    nodes.map(item => [item.id, app.nodePositionById.get(item.id) ?? item.position]),
  )
  return { worker, app: { spaces: app.spaces, nodes: appNodes }, node }
}

type Rect = { x: number; y: number; width: number; height: number }
function expectLayout(
  side: { spaceRect: (id: string) => Rect | null; nodeAt: (id: string) => unknown },
  before: NodeControlWorkspace,
  expected: { spaces: Record<string, Rect>; nodes: Record<string, { x: number; y: number }> },
) {
  for (const space of before.spaces) {
    expect(side.spaceRect(space.id), space.id).toEqual(expected.spaces[space.id] ?? space.rect)
  }
  for (const node of before.nodes) {
    expect(side.nodeAt(node.id), node.id).toEqual(expected.nodes[node.id] ?? node.position)
  }
}

describe('node create in a full Space and a drop into it in OpenCove make room the same way', () => {
  it('the canvas and the Worker import one planner and one set of tree helpers', () => {
    expect(rendererExpand).toBe(domainExpand)
    for (const [name, helper] of Object.entries(rendererTree)) {
      expect(helper, name).toBe(domainTree[name as keyof typeof domainTree])
    }
  })

  it.each<[string, () => NodeControlWorkspace, string, Parameters<typeof expectLayout>[2]]>([
    [
      'enclosed centre of a 3×3 grid',
      () => workspace(fullGrid(template, 3, 3)),
      'r1c1',
      {
        spaces: {
          r1c1: { x: 624, y: 424, width: 600, height: 596 },
          r2c1: { x: 624, y: 1020, width: 600, height: 400 },
        },
        nodes: { 'r2c1-note': { x: 648, y: 1044 } },
      },
    ],
    [
      'nested full Space whose parent is enclosed',
      () => {
        const grid = fullGrid(template, 3, 3)
        const childRect = filling(cell(1, 1))
        return workspace({
          nodes: [
            ...grid.nodes.filter(node => node.id !== 'r1c1-note'),
            boxNote('child-note', filling(childRect)),
          ],
          spaces: [
            ...grid.spaces.map(space => (space.id === 'r1c1' ? { ...space, nodeIds: [] } : space)),
            gridSpace(template, 'child', childRect, ['child-note'], 'r1c1'),
          ],
        })
      },
      'child',
      {
        spaces: {
          // The canvas's minimum Space size applies to a grown Space (564 wide).
          child: { x: 648, y: 448, width: 564, height: 548 },
          r1c1: { x: 624, y: 424, width: 612, height: 596 },
          r2c1: { x: 624, y: 1020, width: 600, height: 400 },
        },
        nodes: { 'r2c1-note': { x: 648, y: 1044 } },
      },
    ],
  ])(
    '%s: the Worker and the canvas produce the written-out layout',
    (_name, make, spaceId, expected) => {
      const before = make()
      const { worker, app, node } = bothSides(before, spaceId)
      expectLayout(
        {
          spaceRect: id => worker.spaces.find(space => space.id === id)!.rect,
          nodeAt: id => worker.nodes.find(item => item.id === id)!.position,
        },
        before,
        expected,
      )
      expectLayout(
        {
          spaceRect: id => app.spaces.find(space => space.id === id)!.rect,
          nodeAt: id => app.nodes.get(id),
        },
        before,
        expected,
      )
      expect(worker.nodes.find(item => item.id === node.id)!.position).toEqual(node.position)
      expect(app.nodes.get(node.id)).toEqual(node.position)
    },
  )
})
