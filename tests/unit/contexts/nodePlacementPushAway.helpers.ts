// @vitest-environment node
import { expect } from 'vitest'
import type {
  NodeControlNode,
  NodeControlSpace,
  NodeControlWorkspace,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import {
  findNewlyCoveredNodes,
  findShownSiblingOverlaps,
} from '../../../src/contexts/workspace/application/nodeControl/nodeLayoutGuard'
import { nodeNearSpaceRects } from '../../../src/contexts/workspace/application/nodeControl/nodeNearSpaceRects'
import { isRectInsideRect } from '../../../src/contexts/space/application/spaceContainment'
import { concurrentNote } from './nodeControlNear.helpers'

type Rect = { x: number; y: number; width: number; height: number }

export const GAP = 24
export const SPACE_W = 600
export const SPACE_H = 400

export function boxNote(id: string, rect: Rect): NodeControlNode {
  return {
    ...concurrentNote(id),
    title: id,
    position: { x: rect.x, y: rect.y },
    width: rect.width,
    height: rect.height,
  }
}

export function gridSpace(
  template: NodeControlSpace,
  id: string,
  rect: Rect | null,
  nodeIds: string[],
  parentSpaceId: string | null = null,
): NodeControlSpace {
  return { ...template, id, name: id, rect, nodeIds, parentSpaceId }
}

/** The cell rectangle of a `canvas arrange`-like grid: 600×400 Spaces, 24 px apart. */
export const cell = (row: number, col: number): Rect => ({
  x: col * (SPACE_W + GAP),
  y: row * (SPACE_H + GAP),
  width: SPACE_W,
  height: SPACE_H,
})

/** One member filling a Space's whole content area: no free slot remains inside. */
export const filling = (rect: Rect): Rect => ({
  x: rect.x + GAP,
  y: rect.y + GAP,
  width: rect.width - 2 * GAP,
  height: rect.height - 2 * GAP,
})

/** A rows×cols grid of full Spaces named `r<row>c<col>`. */
export function fullGrid(template: NodeControlSpace, rows: number, cols: number) {
  const nodes: NodeControlNode[] = []
  const spaces: NodeControlSpace[] = []
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const id = `r${row}c${col}`
      nodes.push(boxNote(`${id}-note`, filling(cell(row, col))))
      spaces.push(gridSpace(template, id, cell(row, col), [`${id}-note`]))
    }
  }
  return { nodes, spaces }
}

const frameOf = (node: NodeControlNode): Rect => ({
  ...node.position,
  width: node.width,
  height: node.height,
})

function parentChainInside(workspace: NodeControlWorkspace) {
  const shown = nodeNearSpaceRects(workspace)
  return workspace.spaces.flatMap(space => {
    const parent = space.parentSpaceId ? shown.get(space.parentSpaceId) : null
    const rect = shown.get(space.id)
    return parent && rect ? [[space.id, isRectInsideRect(rect, parent)] as const] : []
  })
}

/**
 * The invariants of an automatic placement: no new sibling overlap, no newly covered node, a
 * child Space inside its parent stays inside, no membership changes except the placed nodes,
 * and every placed node lies inside the shown rectangle of its Space.
 */
export function expectCleanPlacement(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  placed: { nodeIds: string[]; spaceId: string },
) {
  expect(findShownSiblingOverlaps(before, after)).toEqual([])
  expect(findNewlyCoveredNodes(before, after)).toEqual([])
  const wasInside = new Map(parentChainInside(before))
  for (const [id, inside] of parentChainInside(after)) {
    if (wasInside.get(id)) {
      expect(inside, `${id} stays inside its parent`).toBe(true)
    }
  }
  const placedIds = new Set(placed.nodeIds)
  const membership = (workspace: NodeControlWorkspace) =>
    workspace.spaces.map(space => [
      space.id,
      space.parentSpaceId ?? null,
      space.nodeIds.filter(id => !placedIds.has(id)),
    ])
  expect(membership(after)).toEqual(membership(before))
  const target = after.spaces.find(space => space.id === placed.spaceId)!
  const shown = nodeNearSpaceRects(after).get(target.id)!
  for (const id of placed.nodeIds) {
    expect(target.nodeIds).toContain(id)
    const node = after.nodes.find(candidate => candidate.id === id)!
    expect(isRectInsideRect(frameOf(node), shown), `${id} inside ${target.id}`).toBe(true)
  }
}

/** A placed node is next to the Space's previous rectangle, never across the canvas. */
export function expectBesideSpace(rectBefore: Rect, node: NodeControlNode) {
  const reach = Math.max(node.width, node.height) + 2 * GAP
  const area = {
    x: rectBefore.x - reach,
    y: rectBefore.y - reach,
    width: rectBefore.width + 2 * reach,
    height: rectBefore.height + 2 * reach,
  }
  expect(isRectInsideRect(frameOf(node), area)).toBe(true)
}
