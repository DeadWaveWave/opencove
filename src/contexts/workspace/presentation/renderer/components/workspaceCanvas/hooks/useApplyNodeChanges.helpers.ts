import type { Node } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceSpaceRect, WorkspaceSpaceState } from '../../../types'
import type { LiveNodes } from '../../../utils/canvasLiveNodes'
import type { WorkspaceCanvasNodeDragSession } from './useNodeDragSession'

/**
 * What a batch that is neither a drag frame nor a release does to the document: the windows it
 * removes and the windows it settles, at their normalized position. A select batch has no effect on
 * the document and commits nothing; the selection reaches the canvas store through
 * `onSelectedNodeIdsChange`.
 */
export interface NodesCommit {
  /** The windows the batch removes; what pointed at them is unlinked in the same write. */
  removedIds: ReadonlySet<string>
  /**
   * The windows a settled move places, by id, at the position the node store resolved. The entries
   * hold a position and no flag: the document holds no `dragging`.
   */
  settledPositions: LiveNodes
}

/** What a release writes: the gesture's windows, what the batch removed, the frame rects. */
export interface NodesRelease {
  /** `toLiveNodes` of the release array: the windows the gesture owns, at their release position. */
  liveNodes: LiveNodes
  /** The windows the releasing batch removes (a remove batch that arrives mid-gesture). */
  removedIds: ReadonlySet<string>
  /** The Space frames of a Space-dominant release; null for any other. */
  spaceRects: ReadonlyMap<string, WorkspaceSpaceRect> | null
}

export interface UseApplyNodeChangesParams {
  /** A drag frame: the overlay of the gesture's windows. */
  onNodesChange: (liveNodes: LiveNodes) => void
  /** Any other batch: its removals and settled moves, as one recipe over the committed nodes. */
  onNodesCommit: (commit: NodesCommit) => void
  /** A release: one write of the gesture's windows and Space frames. */
  onNodesRelease: (release: NodesRelease) => void
  clearAgentLaunchToken: (nodeId: string) => void
  normalizePosition: (
    nodeId: string,
    desired: { x: number; y: number },
    size: { width: number; height: number },
  ) => { x: number; y: number }
  applyPendingScrollbacks: (targetNodes: Node<TerminalNodeData>[]) => Node<TerminalNodeData>[]
  nodeDragSession: Pick<
    WorkspaceCanvasNodeDragSession,
    | 'beginNodeDragSession'
    | 'projectNodeDrag'
    | 'applyPendingReleaseProjection'
    | 'endNodeDragSession'
    | 'clearDragStartSpaceSelection'
  >
}

/** The Spaces with the rects of a released frame; the same array when no rect changes. */
export function applySpaceFramePreview(
  spaces: WorkspaceSpaceState[],
  preview: ReadonlyMap<string, WorkspaceSpaceRect>,
): WorkspaceSpaceState[] {
  let hasSpaceChange = false
  const nextSpaces = spaces.map(space => {
    const rect = preview.get(space.id) ?? null
    if (!rect) {
      return space
    }

    if (space.rect && areSpaceRectsEqual(space.rect, rect)) {
      return space
    }

    hasSpaceChange = true
    return { ...space, rect: { ...rect } }
  })

  return hasSpaceChange ? nextSpaces : spaces
}

export function areSpaceRectsEqual(
  a: WorkspaceSpaceRect | null,
  b: WorkspaceSpaceRect | null,
): boolean {
  if (a === b) {
    return true
  }

  if (!a || !b) {
    return false
  }

  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

/**
 * The nodes of a drag frame with every baselined window set back to where its projection starts
 * from. A window the drag holds (`heldNodeIds`: the dragged ones and the overlay's) starts from its
 * drag-start baseline, so one the drag pushed is pushed again from where the drag put it. Any
 * other window starts from where the document has it now (`committedById`), so one that something
 * else moved during the drag is pushed from its new place (#760). Without `committedById` every
 * baselined window starts from its baseline.
 */
export function buildDragBaselineNodes({
  nodes,
  baselinePositionById,
  shiftNodeIds,
  shiftDx = 0,
  shiftDy = 0,
  committedById = null,
  heldNodeIds = null,
}: {
  nodes: Node<TerminalNodeData>[]
  baselinePositionById: Map<string, { x: number; y: number }> | null
  shiftNodeIds: Set<string> | null
  shiftDx?: number
  shiftDy?: number
  committedById?: ReadonlyMap<string, Node<TerminalNodeData>> | null
  heldNodeIds?: ReadonlySet<string> | null
}): Node<TerminalNodeData>[] {
  if (!baselinePositionById) {
    return nodes
  }

  return nodes.map(node => {
    const baseline = baselinePositionById.get(node.id)
    if (!baseline) {
      return node
    }

    const committed = heldNodeIds?.has(node.id) === true ? undefined : committedById?.get(node.id)
    const start = committed ? committed.position : baseline

    const shouldShiftBaseline =
      shiftNodeIds?.has(node.id) === true && (shiftDx !== 0 || shiftDy !== 0)
    const resolvedBaseline = shouldShiftBaseline
      ? { x: start.x + shiftDx, y: start.y + shiftDy }
      : start

    if (node.position.x === resolvedBaseline.x && node.position.y === resolvedBaseline.y) {
      return node
    }

    return { ...node, position: resolvedBaseline }
  })
}

/**
 * The baselines a frame's projection moves to where the document has the window: a window that
 * something else moved during the drag (its committed place is not its baseline), that the drag
 * does not hold yet, and that this frame's projection pushed (`projectedPositionById` puts it
 * elsewhere than where the document has it). From the next frame the drag holds it, in the
 * overlay, and a held window keeps its baseline: this one is the place the drag pushed it from.
 * Null when there is none, which is every frame of an ordinary drag. Iterates `committedNodes`:
 * no map is built.
 */
export function collectPushedWindowBaselines({
  committedNodes,
  baselinePositionById,
  projectedPositionById,
  isHeld,
}: {
  committedNodes: readonly Node<TerminalNodeData>[]
  baselinePositionById: ReadonlyMap<string, { x: number; y: number }>
  projectedPositionById: ReadonlyMap<string, { x: number; y: number }>
  isHeld: (nodeId: string) => boolean
}): Map<string, { x: number; y: number }> | null {
  let rebased: Map<string, { x: number; y: number }> | null = null
  for (const node of committedNodes) {
    const baseline = baselinePositionById.get(node.id)
    const projected = projectedPositionById.get(node.id)
    if (
      !baseline ||
      !projected ||
      isHeld(node.id) ||
      (baseline.x === node.position.x && baseline.y === node.position.y) ||
      (projected.x === node.position.x && projected.y === node.position.y)
    ) {
      continue
    }

    rebased ??= new Map()
    rebased.set(node.id, { x: node.position.x, y: node.position.y })
  }

  return rebased
}

/**
 * The window a live node drag was grabbed by, or null when that cannot be told. React Flow aborts a
 * node-handle drag, and sends no release, when this window leaves the document. The pointer anchor
 * names it while the overlay still holds that window: an anchor that no gesture of this overlay
 * dragged is a stale one, left by an earlier drag. Without an anchor (a touch drag), a drag that
 * moves exactly one window grabbed that window.
 */
export function resolveGrabbedNodeId(
  pointerAnchor: { nodeId: string } | null,
  liveNodes: LiveNodes | null,
): string | null {
  if (pointerAnchor && liveNodes?.get(pointerAnchor.nodeId)?.dragging === true) {
    return pointerAnchor.nodeId
  }

  let draggedId: string | null = null
  let draggedCount = 0
  for (const [id, entry] of liveNodes ?? []) {
    if (entry.dragging === true) {
      draggedId = id
      draggedCount += 1
    }
  }

  return draggedCount === 1 ? draggedId : null
}
