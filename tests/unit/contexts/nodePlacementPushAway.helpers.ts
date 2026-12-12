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
import { SPACE_MIN_SIZE } from '../../../src/contexts/workspace/domain/workspaceSpaceLayout'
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

// ---------------------------------------------------------------------------------------------
// An independent geometric oracle: plain rectangle arithmetic, nothing imported from the planner
// or the layout guard. A Space without a stored rectangle is shown around its content (members
// and child Spaces) with a 24 px margin and at least the canvas's minimum Space size.
// ---------------------------------------------------------------------------------------------

type Point = { x: number; y: number }
type OracleBystander = { id: string; kind: 'space' | 'node'; from: Point; to: Point }

const MARGIN = 24

const rectOfNode = (node: NodeControlNode): Rect => ({
  x: node.position.x,
  y: node.position.y,
  width: node.width,
  height: node.height,
})

/** Positive-area intersection; touching edges do not overlap. */
export const oracleOverlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

const oracleInside = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height

/**
 * Shown rectangles. `members(space)` picks the node ids a rect-less Space is drawn around (all of
 * them by default); `children(space)` the child Spaces it is drawn around.
 */
function oracleShown(
  workspace: NodeControlWorkspace,
  members: (space: NodeControlSpace) => string[] = space => space.nodeIds,
  children: (space: NodeControlSpace) => NodeControlSpace[] = space =>
    workspace.spaces.filter(child => child.parentSpaceId === space.id),
): Map<string, Rect | null> {
  const nodes = new Map(workspace.nodes.map(node => [node.id, node]))
  const shown = new Map<string, Rect | null>()
  const resolve = (space: NodeControlSpace, depth: number): Rect | null => {
    if (shown.has(space.id)) {
      return shown.get(space.id)!
    }
    if (space.rect || depth > 16) {
      shown.set(space.id, space.rect ?? null)
      return space.rect ?? null
    }
    const content = [
      ...members(space).flatMap(id => (nodes.get(id) ? [rectOfNode(nodes.get(id)!)] : [])),
      ...children(space).flatMap(child => {
        const rect = resolve(child, depth + 1)
        return rect ? [rect] : []
      }),
    ]
    const rect = content.length
      ? {
          x: Math.min(...content.map(r => r.x)) - MARGIN,
          y: Math.min(...content.map(r => r.y)) - MARGIN,
          width: Math.max(
            SPACE_MIN_SIZE.width,
            Math.max(...content.map(r => r.x + r.width)) -
              Math.min(...content.map(r => r.x)) +
              2 * MARGIN,
          ),
          height: Math.max(
            SPACE_MIN_SIZE.height,
            Math.max(...content.map(r => r.y + r.height)) -
              Math.min(...content.map(r => r.y)) +
              2 * MARGIN,
          ),
        }
      : null
    shown.set(space.id, rect)
    return rect
  }
  workspace.spaces.forEach(space => resolve(space, 0))
  return shown
}

/**
 * What a command pushed, from the canvas before and after: every Space outside `fixedSpaceIds`
 * whose shown position changed (a Space without a stored rectangle on either side is compared
 * over the members and child Spaces it has on both sides, so a member leaving or arriving does
 * not count),
 * and every other node that moved and is not a member of a Space listed as pushed.
 */
export function oracleExpectedPushed(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  fixedSpaceIds: ReadonlySet<string>,
  placedNodeIds: ReadonlySet<string>,
): OracleBystander[] {
  const beforeSpace = new Map(before.spaces.map(space => [space.id, space]))
  const afterSpace = new Map(after.spaces.map(space => [space.id, space]))
  // Drawn around its content on both sides: compare over the members it has on both sides.
  const commonMembers = (space: NodeControlSpace) => {
    const a = beforeSpace.get(space.id)
    const b = afterSpace.get(space.id)
    if (!a || !b || a.rect || b.rect) {
      return space.nodeIds
    }
    return a.nodeIds.filter(id => b.nodeIds.includes(id))
  }
  const commonChildren = (workspace: NodeControlWorkspace) => (space: NodeControlSpace) =>
    workspace.spaces.filter(
      child =>
        child.parentSpaceId === space.id &&
        beforeSpace.get(child.id)?.parentSpaceId === space.id &&
        afterSpace.get(child.id)?.parentSpaceId === space.id,
    )
  const shownBefore = oracleShown(before, commonMembers, commonChildren(before))
  const shownAfter = oracleShown(after, commonMembers, commonChildren(after))
  const result: OracleBystander[] = []
  const movedSpaces = new Set<string>()
  for (const space of after.spaces) {
    const from = shownBefore.get(space.id)
    const to = shownAfter.get(space.id)
    if (fixedSpaceIds.has(space.id) || !from || !to || (from.x === to.x && from.y === to.y)) {
      continue
    }
    movedSpaces.add(space.id)
    result.push({
      id: space.id,
      kind: 'space',
      from: { x: from.x, y: from.y },
      to: { x: to.x, y: to.y },
    })
  }
  const ownerAfter = new Map(after.spaces.flatMap(space => space.nodeIds.map(id => [id, space.id])))
  const nodeBefore = new Map(before.nodes.map(node => [node.id, node]))
  for (const node of after.nodes) {
    const previous = nodeBefore.get(node.id)
    const owner = ownerAfter.get(node.id)
    if (
      placedNodeIds.has(node.id) ||
      !previous ||
      (previous.position.x === node.position.x && previous.position.y === node.position.y) ||
      (owner && movedSpaces.has(owner))
    ) {
      continue
    }
    result.push({
      id: node.id,
      kind: 'node',
      from: { ...previous.position },
      to: { ...node.position },
    })
  }
  return result.toSorted((a, b) => a.id.localeCompare(b.id))
}

/** `pushed` as the oracle compares it: ids, kinds and positions, in id order. */
export const comparablePushed = (pushed: ReadonlyArray<OracleBystander & { title?: string }>) =>
  pushed
    .map(({ id, kind, from, to }) => ({ id, kind, from: { ...from }, to: { ...to } }))
    .toSorted((a, b) => a.id.localeCompare(b.id))

/** The destination Space and its ancestors: they grow, they are never bystanders. */
export function oracleBranch(workspace: NodeControlWorkspace, spaceId: string | null): Set<string> {
  const branch = new Set<string>()
  for (let id = spaceId; id && !branch.has(id); ) {
    branch.add(id)
    id = workspace.spaces.find(space => space.id === id)?.parentSpaceId ?? null
  }
  return branch
}

/**
 * Layout violations by plain geometry: overlapping placed nodes, nodes inside a Space they are not
 * a member of (nor of a descendant), members outside their Space, and overlapping sibling Spaces.
 */
export function oracleViolations(
  workspace: NodeControlWorkspace,
  placedNodeIds: ReadonlySet<string>,
): string[] {
  const shown = oracleShown(workspace)
  const parentOf = new Map(workspace.spaces.map(space => [space.id, space.parentSpaceId ?? null]))
  const ownerOf = new Map(
    workspace.spaces.flatMap(space => space.nodeIds.map(id => [id, space.id])),
  )
  const within = (spaceId: string | null, ancestorId: string) => {
    for (let id = spaceId, hops = 0; id && hops < 32; id = parentOf.get(id) ?? null, hops++) {
      if (id === ancestorId) {
        return true
      }
    }
    return false
  }
  const out: string[] = []
  for (const node of workspace.nodes) {
    const rect = rectOfNode(node)
    if (placedNodeIds.has(node.id)) {
      for (const other of workspace.nodes) {
        if (other.id !== node.id && oracleOverlap(rect, rectOfNode(other))) {
          out.push(`node ${node.id} overlaps node ${other.id}`)
        }
      }
    }
    const owner = ownerOf.get(node.id) ?? null
    for (const space of workspace.spaces) {
      const box = shown.get(space.id)
      if (!box) {
        continue
      }
      if (oracleInside(rect, box) && !within(owner, space.id)) {
        out.push(`node ${node.id} inside non-member space ${space.id}`)
      }
      if (owner === space.id && !oracleInside(rect, box)) {
        out.push(`member ${node.id} outside space ${space.id}`)
      }
    }
  }
  for (const a of workspace.spaces) {
    for (const b of workspace.spaces) {
      const ra = shown.get(a.id)
      const rb = shown.get(b.id)
      if (
        a.id < b.id &&
        (a.parentSpaceId ?? null) === (b.parentSpaceId ?? null) &&
        ra &&
        rb &&
        oracleOverlap(ra, rb)
      ) {
        out.push(`spaces ${a.id} and ${b.id} overlap`)
      }
    }
  }
  return out
}

/** Violations present after that were not present before (a generated layout may start imperfect). */
export function oracleNewViolations(
  before: NodeControlWorkspace,
  after: NodeControlWorkspace,
  placedNodeIds: ReadonlySet<string>,
): string[] {
  const old = new Set(oracleViolations(before, new Set()))
  return oracleViolations(after, placedNodeIds).filter(item => !old.has(item))
}
