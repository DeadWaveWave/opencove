import { describe, expect, it } from 'vitest'
import { arrangeWorkspaceInSpace } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.inSpace'
import type {
  WorkspaceArrangeNode,
  WorkspaceArrangeSpace,
} from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.shared'
import { resolveCanonicalNodeSize } from '../../../src/contexts/workspace/domain/workspaceNodeSizing'
import { SPACE_MIN_SIZE } from '../../../src/contexts/workspace/domain/workspaceSpaceLayout'

function createNode(id: string, kind: 'note' | 'task', y: number): WorkspaceArrangeNode {
  const size = resolveCanonicalNodeSize({ kind, bucket: 'regular' })
  return { id, position: { x: 24, y }, data: { kind, width: size.width, height: size.height } }
}

describe('workspace arrange in a Space: the minimum Space size', () => {
  it('fills a Space held at its minimum size instead of stacking one narrow column in it', () => {
    // Two notes and a task: one column of them is the smallest content, but a Space is never
    // narrower than SPACE_MIN_SIZE, so that column left the right half of the Space empty.
    const nodes = [
      createNode('note-a', 'note', 24),
      createNode('note-b', 'note', 300),
      createNode('task', 'task', 600),
    ]
    const spaces: WorkspaceArrangeSpace[] = [
      {
        id: 'space',
        nodeIds: nodes.map(node => node.id),
        rect: { x: 0, y: 0, width: 1200, height: 1200 },
      },
    ]

    const result = arrangeWorkspaceInSpace({
      spaceId: 'space',
      nodes,
      spaces,
      viewport: { width: 1440, height: 900 },
    })
    const placed = new Map(result.nodes.map(node => [node.id, node.position]))

    expect(result.spaces[0]!.rect).toMatchObject({
      width: SPACE_MIN_SIZE.width,
      height: SPACE_MIN_SIZE.height,
    })
    // The notes share a column and the task stands to their right.
    expect(placed.get('note-a')!.x).toBe(placed.get('note-b')!.x)
    expect(placed.get('task')!.x).toBeGreaterThan(placed.get('note-a')!.x)
    expect(placed.get('task')!.y).toBe(placed.get('note-a')!.y)
  })
})
