// @vitest-environment node
import { vi } from 'vitest'
import { moveNodesForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlMove'
import { updateNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlUpdate'
import { nodeNearSpaceRects } from '../../../src/contexts/workspace/application/nodeControl/nodeNearSpaceRects'
import type { NodeControlWorkspace } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { findNewSiblingSpaceOverlaps } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import type { MoveNodesInput, UpdateNodeInput } from '../../../src/shared/contracts/dto'
import { fixture as creationFixture, concurrentNote } from './nodeControlNear.helpers'

export const note = (id: string, x: number, y: number) => ({
  ...concurrentNote(id),
  position: { x, y },
  width: 300,
  height: 200,
})

/**
 * Two top-level sibling Spaces ("space" and "other"), a child Space inside "other", and a root
 * node. Rectangles are disjoint at the start.
 */
export function moveFixture() {
  const f = creationFixture()
  const w = f.state().workspaces[0]
  w.nodes = [note('n1', 100, 100), note('n2', 1500, 500), note('r1', 0, 1200)]
  w.spaces = [
    {
      ...w.spaces[0],
      id: 'space',
      name: 'Main',
      nodeIds: ['n1'],
      rect: { x: 0, y: 0, width: 1000, height: 800 },
    },
    {
      ...w.spaces[0],
      id: 'other',
      name: 'Review',
      directoryPath: '/repo/review',
      nodeIds: ['n2'],
      rect: { x: 1400, y: 0, width: 1000, height: 800 },
    },
    {
      ...w.spaces[0],
      id: 'child',
      name: 'Nested',
      parentSpaceId: 'other',
      nodeIds: [],
      rect: { x: 1450, y: 50, width: 400, height: 300 },
    },
  ]
  const listMounts = vi.fn(async (_projectId: string) => [] as { rootPath: string }[])
  const move = (input: Partial<MoveNodesInput>) =>
    moveNodesForNodeControl({
      store: f.store,
      input: { nodeIds: ['n1'], ...input },
      listMounts,
      assertActive: f.runtime.assertActive,
    })
  const update = (input: Partial<UpdateNodeInput>) =>
    updateNodeForNodeControl({
      store: f.store,
      input: { nodeId: 'n1', kind: 'note', ...input },
      assertActive: f.runtime.assertActive,
    })
  return { ...f, listMounts, move, update, workspace: () => f.state().workspaces[0] }
}

export function newOverlaps(before: NodeControlWorkspace, after: NodeControlWorkspace) {
  const derived = nodeNearSpaceRects(before)
  return findNewSiblingSpaceOverlaps(
    before.spaces.map(space => ({ ...space, rect: space.rect ?? derived.get(space.id) })),
    after.spaces,
  )
}

/** Every node is in at most one Space and every member exists. */
export function membershipViolations(workspace: NodeControlWorkspace): string[] {
  const ids = new Set(workspace.nodes.map(node => node.id))
  const owners = new Map<string, number>()
  const problems: string[] = []
  for (const space of workspace.spaces) {
    for (const id of space.nodeIds) {
      owners.set(id, (owners.get(id) ?? 0) + 1)
      if (!ids.has(id)) {
        problems.push(`${space.id} lists missing ${id}`)
      }
    }
  }
  for (const [id, count] of owners) {
    if (count > 1) {
      problems.push(`${id} belongs to ${count} Spaces`)
    }
  }
  return problems
}
