import type { StandardWindowSizeBucket } from '../../../settings/domain'
import { getCollapsedNodeSize } from '../collapsedNodeGeometry'
import { SPACE_MIN_SIZE } from '../workspaceSpaceLayout'
import { resolvePresentedNodeKind } from '../workspaceNodePresentation'
import { resolveLiveRuntimeStatus } from '../workspaceNodeRuntimeStatus'
import {
  WORKSPACE_CANONICAL_GUTTER_PX,
  type Size,
  type WorkspaceNodeKind,
} from '../workspaceNodeSizing'
import { normalizeWorkspaceNodesToCanonicalSizing } from './workspaceArrange.canonicalSizing'
import type {
  WorkspaceArrangeNode,
  WorkspaceArrangeNodeData,
  WorkspaceArrangeResult,
  WorkspaceArrangeSpace,
} from './workspaceArrange.shared'

/**
 * Collapsed windows arrange as cards (docs/ui/SPATIAL_PIXEL_THEME.md). Each container's cards (a
 * Space's own, or the root canvas's) become one block, the block takes part in the arrange as one
 * window of its own size, and the block is then laid back out as its cards. Cards are never resized
 * and keep their window size: only their positions change, and arrange never expands or collapses.
 *
 * The block is a grid of cards one canonical gutter apart, so a card spans two grid columns and one
 * row at the regular size. Its shape:
 * - Beside open windows, the cards stand in columns no taller than the tallest window, and never
 *   in more columns than they would alone: beside a low window the block grows down instead.
 * - Alone, up to 3 cards a row (4 from 7 cards on).
 *
 * Inside a block the cards that need a look come first, then running ones, then the rest, then done
 * ones; each group keeps its reading order.
 */
export const CARD_BLOCK_GAP_PX = WORKSPACE_CANONICAL_GUTTER_PX

/** Which containers' cards are laid out again; every other card only arranges at its card size. */
export type CardBlockScope = { kind: 'all' } | { kind: 'root' } | { kind: 'space'; spaceId: string }

const BLOCK_ID_PREFIX = '\u0000card-block:'
/** A block arranges as a small idea window: it has no pair and is never resized. */
const BLOCK_KIND: WorkspaceNodeKind = 'note'

export function resolveCardBlockShape(
  count: number,
  tallestWindowHeight: number,
): { columns: number; rows: number } {
  if (count <= 0) {
    return { columns: 0, rows: 0 }
  }
  const alone = count <= 3 ? count : count <= 6 ? 3 : 4
  if (tallestWindowHeight <= 0) {
    return { columns: alone, rows: Math.ceil(count / alone) }
  }
  const { height } = getCollapsedNodeSize()
  const rows = Math.max(
    1,
    Math.min(
      count,
      Math.floor((tallestWindowHeight + CARD_BLOCK_GAP_PX) / (height + CARD_BLOCK_GAP_PX)),
    ),
  )
  // Beside a low window the block grows down rather than wider than it would be alone.
  const columns = Math.min(Math.ceil(count / rows), alone)
  return { columns, rows: Math.ceil(count / columns) }
}

type CardRank = 0 | 1 | 2 | 3
const NEEDS_LOOK: CardRank = 0
const RUNNING: CardRank = 1
const REST: CardRank = 2
const DONE: CardRank = 3

/** By the status the card shows: an Agent's live run state while it runs, else the durable one. */
function runtimeRank(data: WorkspaceArrangeNodeData): CardRank {
  const status = resolveLiveRuntimeStatus(data)
  if (status === 'waiting' || status === 'failed') {
    return NEEDS_LOOK
  }
  return status === 'running' ? RUNNING : REST
}

const TASK_RANK: Record<string, CardRank> = { ai_done: NEEDS_LOOK, doing: RUNNING, done: DONE }

const CARD_RANK: Record<WorkspaceNodeKind, (data: WorkspaceArrangeNodeData) => CardRank> = {
  agent: runtimeRank,
  terminal: data =>
    typeof data.exitCode === 'number' && data.exitCode !== 0 ? NEEDS_LOOK : runtimeRank(data),
  task: data => TASK_RANK[data.task?.status ?? ''] ?? REST,
  note: () => REST,
  role: () => REST,
  image: () => REST,
  document: () => REST,
  folder: () => REST,
  website: () => REST,
  plugin: () => REST,
}

/** 0 needs a look (an Agent waiting, a failed run, a task the AI finished), 1 running, 3 done. */
export function rankCardInBlock(data: WorkspaceArrangeNodeData): CardRank {
  return CARD_RANK[resolvePresentedNodeKind(data)](data)
}

/**
 * A Space that holds only cards is as large as its cards; one with a window or a child Space keeps
 * a terminal's room as its minimum.
 */
export function resolveArrangeSpaceMinSize(
  members: WorkspaceArrangeNode[],
  childSpaceCount: number,
): Size {
  return childSpaceCount === 0 &&
    members.length > 0 &&
    members.every(node => node.data.presentation === 'card')
    ? { width: 0, height: 0 }
    : SPACE_MIN_SIZE
}

/** A block's cards in the order they fill it: by rank, each rank in reading order. */
export function orderCardsInBlock<N extends WorkspaceArrangeNode>(cards: N[]): N[] {
  return [...cards]
    .sort(readingOrder)
    .map((node, index) => ({ node, index, rank: rankCardInBlock(node.data) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(entry => entry.node)
}

interface CardBlock<N> {
  id: string
  /** The block's cards, in the order they fill it, left to right then down. */
  cards: N[]
  columns: number
}

function inScope(scope: CardBlockScope, ownerId: string | null): boolean {
  return (
    scope.kind === 'all' || (scope.kind === 'root' ? ownerId === null : ownerId === scope.spaceId)
  )
}

function readingOrder(left: WorkspaceArrangeNode, right: WorkspaceArrangeNode): number {
  return left.position.y - right.position.y || left.position.x - right.position.x
}

function samePosition(left: { x: number; y: number }, right: { x: number; y: number }): boolean {
  return left.x === right.x && left.y === right.y
}

/**
 * Runs an arrange with the collapsed windows in `cardNodeIds` taking part as cards. With no card
 * this is the arrange itself. The nodes and Spaces returned are the caller's own, moved: a card's
 * data is never replaced, and every Space keeps its member list.
 */
export function arrangeWithCardBlocks<
  N extends WorkspaceArrangeNode,
  S extends WorkspaceArrangeSpace,
>(
  {
    nodes,
    spaces,
    cardNodeIds,
    scope,
    alignCanonicalSizes,
    standardWindowSizeBucket,
  }: {
    nodes: N[]
    spaces: S[]
    cardNodeIds: ReadonlySet<string> | undefined
    scope: CardBlockScope
    alignCanonicalSizes: boolean
    standardWindowSizeBucket?: StandardWindowSizeBucket
  },
  arrange: (nodes: N[], spaces: S[]) => WorkspaceArrangeResult<N, S>,
): WorkspaceArrangeResult<N, S> {
  const cards = nodes.filter(node => cardNodeIds?.has(node.id) === true)
  if (cards.length === 0) {
    return arrange(nodes, spaces)
  }

  const card = getCollapsedNodeSize()
  const ownerById = new Map<string, string>()
  for (const space of spaces) {
    for (const nodeId of space.nodeIds) {
      if (!ownerById.has(nodeId)) {
        ownerById.set(nodeId, space.id)
      }
    }
  }
  const ownerOf = (node: N): string | null => ownerById.get(node.id) ?? null

  // The tallest open window of each container, at the size the arrange will give it.
  const sized = normalizeWorkspaceNodesToCanonicalSizing({
    nodes: nodes.filter(node => cardNodeIds?.has(node.id) !== true),
    enabled: alignCanonicalSizes,
    nodeIdSet: new Set(nodes.map(node => node.id)),
    bucket: alignCanonicalSizes ? (standardWindowSizeBucket ?? 'regular') : 'regular',
  }).nodes
  const tallestWindow = new Map<string | null, number>()
  for (const node of sized) {
    const owner = ownerOf(node)
    tallestWindow.set(owner, Math.max(tallestWindow.get(owner) ?? 0, node.data.height))
  }

  const cardsByOwner = new Map<string | null, N[]>()
  for (const node of cards) {
    const owner = ownerOf(node)
    if (inScope(scope, owner)) {
      cardsByOwner.set(owner, [...(cardsByOwner.get(owner) ?? []), node])
    }
  }

  const blocks = new Map<string, CardBlock<N>>()
  const blockIdByOwner = new Map<string | null, string>()
  const blockNodes: N[] = []
  for (const [owner, members] of cardsByOwner) {
    const ordered = orderCardsInBlock(members)
    const { columns, rows } = resolveCardBlockShape(ordered.length, tallestWindow.get(owner) ?? 0)
    const id = `${BLOCK_ID_PREFIX}${owner ?? ''}`
    blocks.set(id, { id, cards: ordered, columns })
    blockIdByOwner.set(owner, id)
    // Not a window: an arrange input the arrange reads like one, dropped again below.
    blockNodes.push({
      id,
      position: {
        x: Math.min(...members.map(node => node.position.x)),
        y: Math.min(...members.map(node => node.position.y)),
      },
      data: {
        kind: BLOCK_KIND,
        presentation: 'card',
        width: columns * card.width + (columns - 1) * CARD_BLOCK_GAP_PX,
        height: rows * card.height + (rows - 1) * CARD_BLOCK_GAP_PX,
      },
    } as unknown as N)
  }

  const blockedIds = new Set(
    [...blocks.values()].flatMap(block => block.cards.map(node => node.id)),
  )
  // Every other card arranges at its card size, as it is drawn; its window size is kept.
  const arrangeNodes = [
    ...nodes.flatMap(node =>
      blockedIds.has(node.id)
        ? []
        : cardNodeIds?.has(node.id) === true
          ? [{ ...node, data: { ...node.data, ...card, presentation: 'card' as const } }]
          : [node],
    ),
    ...blockNodes,
  ]
  const arrangeSpaces = spaces.map(space => {
    const blockId = blockIdByOwner.get(space.id)
    return blockId
      ? { ...space, nodeIds: [...space.nodeIds.filter(id => !blockedIds.has(id)), blockId] }
      : space
  })

  const result = arrange(arrangeNodes, arrangeSpaces)
  if (!result.didChange) {
    return { nodes, spaces, warnings: result.warnings, didChange: false }
  }

  const arrangedById = new Map(result.nodes.map(node => [node.id, node]))
  const placedCards = new Map<string, { x: number; y: number }>()
  for (const block of blocks.values()) {
    const origin = arrangedById.get(block.id)?.position
    if (!origin) {
      continue
    }
    block.cards.forEach((node, index) =>
      placedCards.set(node.id, {
        x: origin.x + (index % block.columns) * (card.width + CARD_BLOCK_GAP_PX),
        y: origin.y + Math.floor(index / block.columns) * (card.height + CARD_BLOCK_GAP_PX),
      }),
    )
  }

  const nextNodes = nodes.map(node => {
    const arranged = arrangedById.get(node.id)
    const position =
      placedCards.get(node.id) ?? (cardNodeIds?.has(node.id) ? arranged?.position : null)
    if (position) {
      return samePosition(position, node.position) ? node : { ...node, position }
    }
    return arranged ?? node
  })
  const arrangedSpaceById = new Map(result.spaces.map(space => [space.id, space]))
  const nextSpaces = spaces.map((space, index) => {
    const arranged = arrangedSpaceById.get(space.id)
    return !arranged || arranged === arrangeSpaces[index]
      ? space
      : { ...arranged, nodeIds: space.nodeIds }
  })
  const didChange =
    nextNodes.some((node, index) => node !== nodes[index]) ||
    nextSpaces.some((space, index) => space !== spaces[index])
  return didChange
    ? { nodes: nextNodes, spaces: nextSpaces, warnings: result.warnings, didChange }
    : { nodes, spaces, warnings: result.warnings, didChange: false }
}
