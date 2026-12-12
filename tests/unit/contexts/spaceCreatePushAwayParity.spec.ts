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

  it.each([[['a', 'b']], [['a', 'c', 'b']], [['b', 'below']]])(
    'selection %j: same Space rectangles and node positions',
    selected => {
      const state = documentState()
      const workspace = state.workspaces[0]
      const placeholder = {
        ...workspace.spaces[0],
        id: 'group',
        name: 'Group',
        nodeIds: [],
        rect: { x: -5000, y: -5000, width: 400, height: 300 },
      }
      const worker = planSpaceGroup({ state, workspace, space: placeholder, nodeIds: selected })
        .state.workspaces[0]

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

      for (const space of worker.spaces) {
        expect(space.rect, space.id).toEqual(app.spaceRects.get(space.id))
      }
      for (const node of worker.nodes) {
        expect(node.position, node.id).toEqual(app.nodePositions.get(node.id))
      }
    },
  )
})
