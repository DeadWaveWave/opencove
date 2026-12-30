// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { planSpaceGroup } from '../../../src/contexts/workspace/application/nodeControl/spaceCreateGroup'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { planCreateSpacePushAway } from '../../../src/contexts/workspace/domain/spaceCreatePushAway'
import { pushAwayLayout as domainPushAwayLayout } from '../../../src/contexts/workspace/domain/spaceLayoutPushAway'
import { computeSpaceRectFromNodes } from '../../../src/contexts/workspace/domain/workspaceSpaceLayout'
import { pushAwayLayout as rendererPushAwayLayout } from '../../../src/contexts/workspace/presentation/renderer/utils/spaceLayout'
import { concurrentNote } from './nodeControlNear.helpers'

const note = (id: string, x: number, y: number) => ({
  ...concurrentNote(id),
  title: id,
  position: { x, y },
  width: 300,
  height: 200,
})

/** Root nodes in a row (A, C, B), a loose node below, and Spaces "Review" and "Progress". */
function documentState(): NodeControlAppState {
  return {
    formatVersion: 1,
    activeWorkspaceId: 'p',
    settings: {},
    workspaces: [
      {
        id: 'p',
        name: 'Project',
        path: '/repo',
        nodes: [
          note('a', 0, 0),
          note('c', 400, 0),
          note('b', 800, 0),
          note('below', 200, 260),
          note('r1', 1200, 40),
          note('p1', 1300, 700),
        ],
        spaces: [
          {
            id: 'review',
            name: 'Review',
            directoryPath: '/repo',
            targetMountId: 'mount',
            labelColor: null,
            nodeIds: ['r1'],
            rect: { x: 1150, y: -10, width: 500, height: 400 },
          },
          {
            id: 'progress',
            name: 'Progress',
            directoryPath: '/repo',
            targetMountId: 'mount',
            labelColor: null,
            nodeIds: ['p1'],
            rect: { x: 1250, y: 650, width: 400, height: 300 },
          },
        ],
      },
    ],
  } as unknown as NodeControlAppState
}

const frame = (node: { position: { x: number; y: number }; width: number; height: number }) => ({
  ...node.position,
  width: node.width,
  height: node.height,
})

describe('space create --move and Create Space in OpenCove lay out the canvas the same way', () => {
  it('the canvas and the Worker import one push-away planner', () => {
    expect(rendererPushAwayLayout).toBe(domainPushAwayLayout)
  })

  // Expected layouts, written out: only what moves is listed; everything else stays where it was.
  type Expected = {
    group: { x: number; y: number; width: number; height: number }
    moved: Record<string, { x: number; y: number }>
  }
  it.each<[string[], Expected]>([
    [
      ['a', 'b'],
      {
        group: { x: -24, y: -24, width: 1148, height: 404 },
        moved: { c: { x: 400, y: -224 }, below: { x: 200, y: 380 } },
      },
    ],
    [
      ['a', 'c', 'b'],
      { group: { x: -24, y: -24, width: 1148, height: 404 }, moved: { below: { x: 200, y: 380 } } },
    ],
    [
      ['b', 'below'],
      {
        group: { x: 176, y: -24, width: 948, height: 508 },
        moved: { a: { x: -124, y: 0 }, c: { x: 400, y: -224 } },
      },
    ],
  ])(
    'selection %j: the Worker and the canvas produce the expected layout',
    (selected, expected) => {
      const state = documentState()
      const workspace = state.workspaces[0]
      const placeholder = {
        ...workspace.spaces[0],
        id: 'group',
        name: 'Group',
        nodeIds: [],
        rect: { x: -5000, y: -5000, width: 400, height: 300 },
      }
      const worker = planSpaceGroup({
        state,
        workspace,
        space: placeholder,
        nodeIds: selected,
        rootDirectory: null,
      }).state.workspaces[0]

      // The canvas recipe (useSpaces.createSpace): the new Space wraps the selection where it is.
      const selectedNodes = workspace.nodes.filter(node => selected.includes(node.id))
      const app = planCreateSpacePushAway({
        spaces: [
          ...workspace.spaces,
          {
            id: 'group',
            nodeIds: selected,
            rect: computeSpaceRectFromNodes(selectedNodes.map(frame)),
          },
        ],
        nodes: workspace.nodes.map(node => ({ id: node.id, rect: frame(node) })),
        newSpaceId: 'group',
      })

      for (const space of workspace.spaces) {
        expect(worker.spaces.find(item => item.id === space.id)!.rect, space.id).toEqual(space.rect)
        expect(app.spaceRects.get(space.id), space.id).toEqual(space.rect)
      }
      expect(worker.spaces.find(item => item.id === 'group')!.rect).toEqual(expected.group)
      expect(app.spaceRects.get('group')).toEqual(expected.group)
      for (const node of workspace.nodes) {
        const want = expected.moved[node.id] ?? node.position
        expect(worker.nodes.find(item => item.id === node.id)!.position, node.id).toEqual(want)
        expect(app.nodePositions.get(node.id), node.id).toEqual(want)
      }
    },
  )

  it('moves a pushed Space as a subtree: a child Space stays inside its parent', () => {
    const plan = planCreateSpacePushAway({
      spaces: [
        { id: 'parent', nodeIds: ['n1'], rect: { x: 0, y: 0, width: 600, height: 400 } },
        {
          id: 'child',
          parentSpaceId: 'parent',
          nodeIds: ['c1'],
          rect: { x: 300, y: 50, width: 250, height: 300 },
        },
        { id: 'group', nodeIds: ['loose'], rect: { x: 596, y: -24, width: 148, height: 148 } },
      ],
      nodes: [
        { id: 'n1', rect: { x: 20, y: 40, width: 200, height: 200 } },
        { id: 'c1', rect: { x: 320, y: 80, width: 200, height: 200 } },
        { id: 'loose', rect: { x: 620, y: 0, width: 100, height: 100 } },
      ],
      newSpaceId: 'group',
    })
    const parent = plan.spaceRects.get('parent')!
    const dx = parent.x
    expect(dx).not.toBe(0)
    expect(parent).toEqual({ x: dx, y: 0, width: 600, height: 400 })
    expect(plan.spaceRects.get('child')).toEqual({ x: 300 + dx, y: 50, width: 250, height: 300 })
    expect(plan.nodePositions.get('n1')).toEqual({ x: 20 + dx, y: 40 })
    expect(plan.nodePositions.get('c1')).toEqual({ x: 320 + dx, y: 80 })
    expect(plan.spaceRects.get('group')).toEqual({ x: 596, y: -24, width: 148, height: 148 })
  })
})
