import { describe, expect, it } from 'vitest'
import { assertArrangeKeepsSpaceContainment } from '../../../src/contexts/workspace/application/nodeControl/nodeControlArrange'
import type {
  WorkspaceArrangeNode,
  WorkspaceArrangeSpace,
} from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.shared'

function note(id: string, x: number, y: number): WorkspaceArrangeNode {
  return { id, position: { x, y }, data: { kind: 'note', width: 300, height: 200 } }
}

const parent: WorkspaceArrangeSpace = {
  id: 'research',
  nodeIds: ['n1'],
  rect: { x: 0, y: 0, width: 1000, height: 800 },
}
const child: WorkspaceArrangeSpace = {
  id: 'later',
  nodeIds: ['q'],
  rect: { x: 500, y: 400, width: 420, height: 300 },
  parentSpaceId: 'research',
}
const before = {
  nodes: [note('n1', 24, 24), note('q', 524, 424)],
  spaces: [parent, child],
}

describe('the Worker refuses an arrange plan that breaks Space containment (I4)', () => {
  it('accepts a plan that keeps every child and member inside', () => {
    const moved = {
      nodes: [note('n1', 124, 24), note('q', 124, 324)],
      spaces: [parent, { ...child, rect: { ...child.rect!, x: 100, y: 300 } }],
    }
    expect(() => assertArrangeKeepsSpaceContainment(before, moved)).not.toThrow()
  })

  it('refuses a plan that leaves a child Space outside its parent', () => {
    const shrunk = {
      nodes: before.nodes,
      spaces: [{ ...parent, rect: { x: 0, y: 0, width: 400, height: 300 } }, child],
    }
    expect(() => assertArrangeKeepsSpaceContainment(before, shrunk)).toThrow(
      expect.objectContaining({
        code: 'layout.would_overlap',
        debugMessage:
          'Arrange produced a layout that breaks Space containment. Nothing was changed.',
        details: {
          reason: 'arrange_breaks_containment',
          violations: [{ kind: 'space_outside_parent', spaceId: 'later', containerId: 'research' }],
        },
      }),
    )
  })

  it('refuses a plan that moves a member out of its Space', () => {
    const stray = { nodes: [note('n1', 24, 24), note('q', 3000, 3000)], spaces: before.spaces }
    expect(() => assertArrangeKeepsSpaceContainment(before, stray)).toThrow(
      expect.objectContaining({ code: 'layout.would_overlap' }),
    )
  })

  it('does not blame an arrange for a violation the canvas already had', () => {
    const broken = { nodes: [note('n1', 24, 24), note('q', 3000, 3000)], spaces: before.spaces }
    const unchanged = { nodes: broken.nodes.map(item => ({ ...item })), spaces: broken.spaces }
    expect(() => assertArrangeKeepsSpaceContainment(broken, unchanged)).not.toThrow()
  })
})
