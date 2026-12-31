import type { Node } from '@xyflow/react'
import {
  collectAncestorSpaces,
  mapNodeIdToOwningSpaceId,
} from '@contexts/space/application/spaceTree'
import type { Point, TerminalNodeData, WorkspaceSpaceRect, WorkspaceSpaceState } from '../types'
import {
  collectSpaceDescendantIds,
  collectSpaceNodeIds,
  getCollapsedNodeSize,
  getNodeDisplaySize,
  setCollapsed,
  type CanvasCollapseState,
} from './canvasCollapse'
import {
  canRestoreCollapsedArrangement,
  createCollapseArrangeSnapshot,
  isSameLength,
  type CollapseArrangement,
  type CollapseArrangeSnapshot,
} from './canvasCollapseArrange.snapshot'
import { SPACE_FRAME_MIN_WIDTH } from './spaceLayout'
import {
  CARD_BLOCK_GAP_PX,
  orderCardsInBlock,
  resolveCardBlockShape,
} from '@contexts/workspace/domain/workspaceArrange/workspaceArrange.cardBlocks'
export {
  canRestoreCollapsedArrangement,
  type CollapseArrangeSnapshot,
} from './canvasCollapseArrange.snapshot'

const PADDING = 24
const GAP = 16
const CARD_GAP = CARD_BLOCK_GAP_PX

/**
 * Arrange display cards while retaining runtime sizes and each node's Space owner. `previous` is
 * the undo entry the Space already has: while it can still be restored, the new entry goes back to
 * the same layout, the one from before the first press. An entry that cannot be restored any more
 * is older than a change of the layout, so the new entry starts from the layout as it is.
 */
export function planCollapsedArrangement(
  spaceId: string,
  nodes: Node<TerminalNodeData>[],
  spaces: WorkspaceSpaceState[],
  collapse: CanvasCollapseState,
  previous?: CollapseArrangeSnapshot,
): (CollapseArrangement & { snapshot: CollapseArrangeSnapshot }) | null {
  if (!spaces.find(space => space.id === spaceId)?.rect) {
    return null
  }
  const ids = collectSpaceNodeIds(spaceId, spaces)
  const descendants = collectSpaceDescendantIds(spaceId, spaces)
  const affected = new Set([
    ...descendants,
    ...collectAncestorSpaces(spaces, spaceId).map(space => space.id),
  ])
  const ownerByNodeId = mapNodeIdToOwningSpaceId(spaces)
  const rects = new Map(
    spaces.flatMap(space => (space.rect ? [[space.id, { ...space.rect }] as const] : [])),
  )
  const positions = new Map<string, Point>()
  const collapsedNodeIds = { ...collapse.collapsedNodeIds }
  for (const id of ids) {
    collapsedNodeIds[id] = true
  }

  for (const space of deepestFirst(spaces, descendants)) {
    const rect = rects.get(space.id)
    if (!rect) {
      continue
    }
    separateChildFrames(space.id, spaces, nodes, rects, positions)
    const children = spaces
      .filter(child => child.parentSpaceId === space.id)
      .flatMap(child => {
        const frame = rects.get(child.id)
        return frame ? [frame] : []
      })
    // The Space's windows all become cards: one block, shaped and ordered as an arrange does.
    const members = orderCardsInBlock(nodes.filter(node => ownerByNodeId.get(node.id) === space.id))
    const cardWidth = members.length ? getCollapsedNodeSize().width : 0
    const columns = Math.max(1, resolveCardBlockShape(members.length, 0).columns)
    const width = Math.max(
      SPACE_FRAME_MIN_WIDTH,
      members.length ? columns * cardWidth + (columns - 1) * CARD_GAP + PADDING * 2 : 0,
      ...children.map(child => child.x + child.width + 12 - rect.x),
    )
    let y = Math.max(rect.y + PADDING, ...children.map(child => child.y + child.height + GAP))
    let bottom = Math.max(
      rect.y + PADDING * 2,
      ...children.map(child => child.y + child.height + 12),
    )
    for (let offset = 0; offset < members.length; offset += columns) {
      const row = members.slice(offset, offset + columns)
      row.forEach((node, column) =>
        positions.set(node.id, {
          x: rect.x + PADDING + column * (cardWidth + CARD_GAP),
          y,
        }),
      )
      const rowHeight = getCollapsedNodeSize().height
      bottom = Math.max(bottom, y + rowHeight + PADDING)
      y += rowHeight + CARD_GAP
    }
    rects.set(space.id, { ...rect, width, height: bottom - rect.y })
  }

  const nextNodes = nodes.map(node => {
    const position = positions.get(node.id)
    return position && (node.position.x !== position.x || node.position.y !== position.y)
      ? { ...node, position }
      : node
  })
  // If this was a child Space, expand its ancestors without relocating unrelated windows.
  fitFrames(spaces, nextNodes, rects, affected, collapsedNodeIds)
  const nextSpaces = withFrames(spaces, rects, affected)
  const collapsedSpaceIds = Object.fromEntries(
    Object.entries(collapse.collapsedSpaceIds).filter(([id]) => !descendants.has(id)),
  )
  const nextState = { collapsedNodeIds, collapsedSpaceIds }
  if (
    nextNodes.every(
      ({ position }, index) =>
        isSameLength(position.x, nodes[index].position.x) &&
        isSameLength(position.y, nodes[index].position.y),
    ) &&
    nextSpaces.every((space, index) => space === spaces[index]) &&
    [...ids].every(id => collapse.collapsedNodeIds[id]) &&
    ![...descendants].some(id => collapse.collapsedSpaceIds[id])
  ) {
    return null
  }
  return {
    nodes: nextNodes,
    spaces: nextSpaces,
    state: nextState,
    snapshot: createCollapseArrangeSnapshot({
      spaceId,
      before: previous
        ? restoreCollapsedArrangement(previous, nodes, spaces, collapse)
        : { nodes, spaces, state: collapse },
      nextNodes,
      nextSpaces,
      nextState,
      ids,
      descendants,
      affected,
    }),
  }
}

export function restoreCollapsedArrangement(
  snapshot: CollapseArrangeSnapshot,
  nodes: Node<TerminalNodeData>[],
  spaces: WorkspaceSpaceState[],
  state: CanvasCollapseState,
): CollapseArrangement {
  if (!canRestoreCollapsedArrangement(snapshot, nodes, spaces, state)) {
    return { nodes, spaces, state }
  }
  const active = new Set([
    ...collectSpaceDescendantIds(snapshot.spaceId, spaces),
    ...collectAncestorSpaces(spaces, snapshot.spaceId).map(space => space.id),
  ])
  const rects = new Map(
    spaces.flatMap(space => (space.rect ? [[space.id, { ...space.rect }] as const] : [])),
  )
  const deltas = new Map<string, Point>()
  for (const space of spaces) {
    const frame = snapshot.frames[space.id]
    if (
      !space.rect ||
      !frame ||
      !active.has(space.id) ||
      (space.parentSpaceId ?? null) !== frame.parentSpaceId
    ) {
      continue
    }
    const delta = { x: space.rect.x - frame.arranged.x, y: space.rect.y - frame.arranged.y }
    deltas.set(space.id, delta)
    rects.set(space.id, {
      ...frame.before,
      x: frame.before.x + delta.x,
      y: frame.before.y + delta.y,
    })
  }
  const ownerByNodeId = mapNodeIdToOwningSpaceId(spaces)
  let collapsedNodeIds = state.collapsedNodeIds
  const nextNodes = nodes.map(node => {
    const previous = snapshot.positions[node.id]
    const owner = ownerByNodeId.get(node.id)
    const delta = owner ? deltas.get(owner) : null
    if (!previous || !delta || snapshot.ownerByNodeId[node.id] !== owner) {
      return node
    }
    collapsedNodeIds = setCollapsed(
      collapsedNodeIds,
      node.id,
      snapshot.collapsedNodeIds[node.id] === true,
    )
    return { ...node, position: { x: previous.x + delta.x, y: previous.y + delta.y } }
  })
  const restoredIds = new Set(deltas.keys())
  // Preserve containment when a child Space was coherently translated after arranging.
  fitFrames(spaces, nextNodes, rects, restoredIds, collapsedNodeIds)
  return {
    nodes: nextNodes,
    spaces: withFrames(spaces, rects, restoredIds),
    state: { ...state, collapsedNodeIds },
  }
}

/**
 * The Spaces with the frames of `ids` (and nothing else) grown to hold their display contents:
 * windows and cards with the arrange padding, child Spaces with 12px. Spaces that already hold
 * theirs are returned as they were.
 */
export function fitSpaceFrames(
  spaces: WorkspaceSpaceState[],
  nodes: Node<TerminalNodeData>[],
  ids: Set<string>,
  collapsedNodeIds: CanvasCollapseState['collapsedNodeIds'],
): WorkspaceSpaceState[] {
  const rects = new Map(
    spaces.flatMap(space => (space.rect ? [[space.id, { ...space.rect }] as const] : [])),
  )
  fitFrames(spaces, nodes, rects, ids, collapsedNodeIds)
  const next = withFrames(spaces, rects, ids)
  return next.every((space, index) => space === spaces[index]) ? spaces : next
}

function deepestFirst(spaces: WorkspaceSpaceState[], ids: Set<string>): WorkspaceSpaceState[] {
  return spaces
    .filter(space => ids.has(space.id))
    .sort(
      (left, right) =>
        collectAncestorSpaces(spaces, right.id).length -
        collectAncestorSpaces(spaces, left.id).length,
    )
}

function isSameRect(left: WorkspaceSpaceRect, right: WorkspaceSpaceRect): boolean {
  return (
    isSameLength(left.x, right.x) &&
    isSameLength(left.y, right.y) &&
    isSameLength(left.width, right.width) &&
    isSameLength(left.height, right.height)
  )
}

function withFrames(
  spaces: WorkspaceSpaceState[],
  rects: Map<string, WorkspaceSpaceRect>,
  ids: Set<string>,
) {
  return spaces.map(space => {
    const rect = ids.has(space.id) ? rects.get(space.id) : undefined
    return rect && space.rect && !isSameRect(rect, space.rect) ? { ...space, rect } : space
  })
}

function fitFrames(
  spaces: WorkspaceSpaceState[],
  nodes: Node<TerminalNodeData>[],
  rects: Map<string, WorkspaceSpaceRect>,
  ids: Set<string>,
  collapsedNodeIds: CanvasCollapseState['collapsedNodeIds'],
): void {
  const ownerByNodeId = mapNodeIdToOwningSpaceId(spaces)
  for (const space of deepestFirst(spaces, ids)) {
    const rect = rects.get(space.id)
    if (!rect) {
      continue
    }
    const contents = [
      ...nodes
        .filter(node => ownerByNodeId.get(node.id) === space.id)
        .map(node => ({
          ...node.position,
          ...getNodeDisplaySize(node, collapsedNodeIds),
          padding: PADDING,
        })),
      ...spaces
        .filter(child => child.parentSpaceId === space.id)
        .flatMap(child => {
          const childRect = rects.get(child.id)
          return childRect ? [{ ...childRect, padding: 12 }] : []
        }),
    ]
    const x = Math.min(rect.x, ...contents.map(item => item.x - item.padding))
    const y = Math.min(rect.y, ...contents.map(item => item.y - item.padding))
    rects.set(space.id, {
      x,
      y,
      width:
        Math.max(rect.x + rect.width, ...contents.map(item => item.x + item.width + item.padding)) -
        x,
      height:
        Math.max(
          rect.y + rect.height,
          ...contents.map(item => item.y + item.height + item.padding),
        ) - y,
    })
  }
}

function separateChildFrames(
  parentId: string,
  spaces: WorkspaceSpaceState[],
  nodes: Node<TerminalNodeData>[],
  rects: Map<string, WorkspaceSpaceRect>,
  positions: Map<string, Point>,
): void {
  const placed: WorkspaceSpaceRect[] = []
  const parent = rects.get(parentId)
  for (const child of spaces.filter(space => space.parentSpaceId === parentId)) {
    const current = rects.get(child.id)
    if (!current) {
      continue
    }
    const x = Math.max(current.x, (parent?.x ?? current.x - 12) + 12)
    let y = Math.max(current.y, (parent?.y ?? current.y - 12) + 12)
    // Existing order wins; only a newly overlapping sibling is moved down.
    for (let changed = true; changed; ) {
      changed = false
      for (const frame of placed) {
        if (
          x < frame.x + frame.width + GAP &&
          x + current.width + GAP > frame.x &&
          y < frame.y + frame.height + GAP &&
          y + current.height + GAP > frame.y
        ) {
          y = frame.y + frame.height + GAP
          changed = true
        }
      }
    }
    const dx = x - current.x
    const dy = y - current.y
    if (dx !== 0 || dy !== 0) {
      const childIds = collectSpaceDescendantIds(child.id, spaces)
      for (const id of childIds) {
        const frame = rects.get(id)
        if (frame) {
          rects.set(id, { ...frame, x: frame.x + dx, y: frame.y + dy })
        }
      }
      const nodeIds = collectSpaceNodeIds(child.id, spaces)
      for (const node of nodes) {
        if (!nodeIds.has(node.id)) {
          continue
        }
        const position = positions.get(node.id) ?? node.position
        positions.set(node.id, { x: position.x + dx, y: position.y + dy })
      }
    }
    placed.push(rects.get(child.id)!)
  }
}
