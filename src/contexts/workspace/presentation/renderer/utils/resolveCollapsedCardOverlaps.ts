import type { Node } from '@xyflow/react'
import { collectAncestorSpaces, mapNodeIdToOwningSpaceId } from '@contexts/space/application'
import type { Point, TerminalNodeData, WorkspaceSpaceState } from '../types'
import { getCollapsedNodeSize, type CollapsedIds } from './canvasCollapse'
import { fitSpaceFrames } from './canvasCollapseArrange'

/** The collapse arrange's spacing, so a repaired group reads like an arranged one. */
const PADDING = 24
const GAP = 16
/** Cards closer than this belong to the same group: an icon grid's rows sit 32px apart as cards. */
const NEAR = 48

interface Box {
  x: number
  y: number
  width: number
  height: number
}

const overlaps = (a: Box, b: Box, margin = 0) =>
  a.x - margin < b.x + b.width &&
  a.x + a.width + margin > b.x &&
  a.y - margin < b.y + b.height &&
  a.y + a.height + margin > b.y

/**
 * Cards laid out for the smaller desktop icons overlap once they open at card size. Cards of the
 * same owner (a Space, or the root canvas) that sit within 48px of one another form a group; each
 * group in which two cards overlap is laid out again in reading order, on the collapse arrange's
 * grid from the group's top-left corner. It takes as many columns as the owner's frame holds (as
 * the group was wide on the root canvas), and at least enough for a roughly square block. Slots
 * taken by another card, an open window or a Space of the owner are skipped. Groups without an
 * overlap, and every window, keep their place; owners grow to hold what moved.
 *
 * Returns null when no cards overlap, so a document already repaired is not written again.
 */
export function resolveCollapsedCardOverlaps(
  nodes: Node<TerminalNodeData>[],
  spaces: WorkspaceSpaceState[],
  collapsedNodeIds: CollapsedIds,
): { nodes: Node<TerminalNodeData>[]; spaces: WorkspaceSpaceState[] } | null {
  const card = getCollapsedNodeSize()
  const ownerByNodeId = mapNodeIdToOwningSpaceId(spaces)
  const boxes = new Map<string, Box>()
  const groups = new Map<string | null, Node<TerminalNodeData>[]>()
  for (const node of nodes) {
    if (!collapsedNodeIds[node.id] || node.hidden) {
      continue
    }
    boxes.set(node.id, { ...node.position, ...card })
    const owner = ownerByNodeId.get(node.id) ?? null
    groups.set(owner, [...(groups.get(owner) ?? []), node])
  }

  const moved = new Map<string, Point>()
  const owners = new Set<string>()
  for (const [owner, members] of groups) {
    for (const cluster of overlappingClusters(members, boxes)) {
      const obstacles = [
        ...[...boxes].filter(([id]) => !cluster.some(node => node.id === id)).map(([, box]) => box),
        ...nodes
          .filter(
            node =>
              !collapsedNodeIds[node.id] &&
              !node.hidden &&
              (ownerByNodeId.get(node.id) ?? null) === owner,
          )
          .map(node => ({ ...node.position, width: node.data.width, height: node.data.height })),
        ...spaces.flatMap(space =>
          space.rect && (space.parentSpaceId ?? null) === owner ? [space.rect] : [],
        ),
      ]
      const frame = (owner ? spaces.find(space => space.id === owner)?.rect : null) ?? undefined
      for (const [id, position] of reflow(cluster, boxes, obstacles, frame, card)) {
        moved.set(id, position)
        boxes.set(id, { ...position, ...card })
      }
      if (owner) {
        owners.add(owner)
      }
    }
  }
  if (moved.size === 0) {
    return null
  }

  const nextNodes = nodes.map(node => {
    const position = moved.get(node.id)
    return position ? { ...node, position } : node
  })
  const grown = new Set(owners)
  for (const owner of owners) {
    for (const ancestor of collectAncestorSpaces(spaces, owner)) {
      grown.add(ancestor.id)
    }
  }
  return {
    nodes: nextNodes,
    spaces: fitSpaceFrames(spaces, nextNodes, grown, collapsedNodeIds),
  }
}

/** Groups of cards within `NEAR` of one another that hold an overlap, each in reading order. */
function overlappingClusters(
  members: Node<TerminalNodeData>[],
  boxes: Map<string, Box>,
): Node<TerminalNodeData>[][] {
  const ordered = [...members].sort(
    (a, b) => a.position.y - b.position.y || a.position.x - b.position.x || compare(a.id, b.id),
  )
  const seen = new Set<string>()
  const clusters: Node<TerminalNodeData>[][] = []
  for (const start of ordered) {
    if (seen.has(start.id)) {
      continue
    }
    seen.add(start.id)
    const cluster = [start]
    let overlapping = false
    for (let index = 0; index < cluster.length; index++) {
      const box = boxes.get(cluster[index]!.id)!
      for (const other of ordered) {
        if (other === cluster[index]) {
          continue
        }
        const otherBox = boxes.get(other.id)!
        overlapping ||= overlaps(box, otherBox)
        if (!seen.has(other.id) && overlaps(box, otherBox, NEAR)) {
          seen.add(other.id)
          cluster.push(other)
        }
      }
    }
    if (overlapping) {
      clusters.push(
        cluster.sort(
          (a, b) =>
            a.position.y - b.position.y || a.position.x - b.position.x || compare(a.id, b.id),
        ),
      )
    }
  }
  return clusters
}

function reflow(
  cluster: Node<TerminalNodeData>[],
  boxes: Map<string, Box>,
  obstacles: Box[],
  frame: Box | undefined,
  card: { width: number; height: number },
): Map<string, Point> {
  const clusterBoxes = cluster.map(node => boxes.get(node.id)!)
  const left = Math.min(...clusterBoxes.map(box => box.x))
  const top = Math.min(...clusterBoxes.map(box => box.y))
  const right = frame
    ? frame.x + frame.width - PADDING
    : Math.max(...clusterBoxes.map(box => box.x + box.width))
  const columns = Math.max(
    1,
    Math.floor((right - left + GAP) / (card.width + GAP)),
    // A 252×80 card is about three times as wide as tall: √(n/3) columns make a square block.
    Math.min(cluster.length, Math.ceil(Math.sqrt(cluster.length / 3))),
  )
  const positions = new Map<string, Point>()
  let slot = 0
  for (const node of cluster) {
    for (;;) {
      const position = {
        x: left + (slot % columns) * (card.width + GAP),
        y: top + Math.floor(slot / columns) * (card.height + GAP),
      }
      slot++
      if (!obstacles.some(box => overlaps({ ...position, ...card }, box))) {
        positions.set(node.id, position)
        break
      }
    }
  }
  return new Map(
    [...positions].filter(([id, position]) => {
      const box = boxes.get(id)!
      return box.x !== position.x || box.y !== position.y
    }),
  )
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
