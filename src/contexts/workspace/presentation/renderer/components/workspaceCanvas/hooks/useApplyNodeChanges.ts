import { killUnownedNodeRuntime } from '../../../utils/managedClaudeLifecycle'
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { applyNodeChanges } from '@xyflow/react'
import type { Node, NodeChange, NodePositionChange } from '@xyflow/react'
import type { TerminalNodeData } from '../../../types'
import { applyLiveNodes, toLiveNodes, type LiveNode } from '../../../utils/canvasLiveNodes'
import { cleanupNodeRuntimeArtifacts } from '../../../utils/nodeRuntimeCleanup'
import { resolvedRuntimeSessionId } from '../../../utils/resolvedRuntimeSessionId'
import {
  useCanvasInteractionCommands,
  useCanvasSelectionCommands,
  useReadCanvasDocument,
  useReadCanvasInteraction,
} from '../../../store/canvasStoreContext'
import { TERMINAL_LAYOUT_SYNC_EVENT } from '../../terminalNode/constants'
import { resolveGrabbedNodeId, type UseApplyNodeChangesParams } from './useApplyNodeChanges.helpers'
import { useDecorateCommittedNodes } from './useDecorateCommittedNodes'
import { publishWorkspaceNodesClosed } from '../nodeClosureEvents'

type WorkspaceNodeChange = NodeChange<Node<TerminalNodeData>>
type ContinuousDragPositionChange = NodePositionChange & { dragging: true }

const MULTI_NODE_CONTINUOUS_DRAG_MIN_FRAME_MS = 24

function isContinuousDragPositionChange(
  change: WorkspaceNodeChange,
): change is ContinuousDragPositionChange {
  return change.type === 'position' && change.dragging !== false
}

function toContinuousDragPositionChanges(
  changes: WorkspaceNodeChange[],
): ContinuousDragPositionChange[] | null {
  if (changes.length === 0) {
    return null
  }

  const positionChanges = changes.filter(isContinuousDragPositionChange)
  return positionChanges.length === changes.length ? positionChanges : null
}

function mergeContinuousDragPositionChanges(
  previousChanges: ContinuousDragPositionChange[] | null,
  nextChanges: ContinuousDragPositionChange[],
): ContinuousDragPositionChange[] {
  if (!previousChanges) {
    return nextChanges
  }

  const nextPositionChangeById = new Map<string, ContinuousDragPositionChange>()
  for (const change of previousChanges) {
    nextPositionChangeById.set(change.id, change)
  }

  for (const change of nextChanges) {
    nextPositionChangeById.set(change.id, change)
  }

  return [...nextPositionChangeById.values()]
}

function resolveContinuousDragMinFrameMs(changes: ContinuousDragPositionChange[]): number {
  const changedNodeIds = new Set(changes.map(change => change.id))
  return changedNodeIds.size > 1 ? MULTI_NODE_CONTINUOUS_DRAG_MIN_FRAME_MS : 0
}

/**
 * Takes removed windows out of `nodes` and unlinks what pointed at them: a task loses its linked
 * agent, an agent its task. Returns `nodes` itself when no window of it is removed or linked.
 */
export function removeNodesAndUnlink(
  nodes: Node<TerminalNodeData>[],
  removedIds: ReadonlySet<string>,
): Node<TerminalNodeData>[] {
  if (removedIds.size === 0) {
    return nodes
  }

  const now = new Date().toISOString()
  let didChange = false

  const next = nodes.flatMap(node => {
    if (removedIds.has(node.id)) {
      didChange = true
      return []
    }

    if (
      node.data.kind === 'task' &&
      node.data.task &&
      node.data.task.linkedAgentNodeId &&
      removedIds.has(node.data.task.linkedAgentNodeId)
    ) {
      didChange = true
      return [
        {
          ...node,
          data: {
            ...node.data,
            task: {
              ...node.data.task,
              linkedAgentNodeId: null,
              status: node.data.task.status === 'doing' ? 'todo' : node.data.task.status,
              updatedAt: now,
            },
          },
        },
      ]
    }

    if (
      node.data.kind === 'agent' &&
      node.data.agent &&
      node.data.agent.taskId &&
      removedIds.has(node.data.agent.taskId)
    ) {
      didChange = true
      return [
        {
          ...node,
          data: {
            ...node.data,
            agent: {
              ...node.data.agent,
              taskId: null,
            },
          },
        },
      ]
    }

    return [node]
  })

  return didChange ? next : nodes
}

function resolveNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

export function useWorkspaceCanvasApplyNodeChanges({
  onNodesChange,
  onNodesCommit,
  onNodesRelease,
  clearAgentLaunchToken,
  normalizePosition,
  applyPendingScrollbacks,
  nodeDragSession,
}: UseApplyNodeChangesParams): {
  applyChanges: (changes: NodeChange<Node<TerminalNodeData>>[]) => void
  /**
   * Ends a node drag whose grabbed window is not in `nodes` any more. `CanvasEffects` calls it with
   * the committed nodes it subscribed to.
   */
  abortDragIfGrabbedWindowGone: (nodes: readonly Node<TerminalNodeData>[]) => void
} {
  const readDocument = useReadCanvasDocument()
  const decorateCommittedNodes = useDecorateCommittedNodes()
  const readInteraction = useReadCanvasInteraction()
  const selectionCommands = useCanvasSelectionCommands()
  const { endLiveNodes, setNodeDragging, setExclusiveNodeDragAnchor, endNodeDragGesture } =
    useCanvasInteractionCommands()
  const pendingContinuousDragChangesRef = useRef<ContinuousDragPositionChange[] | null>(null)
  const pendingContinuousDragFrameRef = useRef<number | null>(null)
  const lastContinuousDragFlushAtRef = useRef(0)

  // This hook is the one writer of the dragging flag and of the exclusive anchor, both in the
  // canvas store: a batch sets them, and the end of a gesture that gets no release (an abort, a
  // workspace switch) clears them.
  const clearExclusiveAnchor = useCallback(() => {
    setExclusiveNodeDragAnchor(null)
  }, [setExclusiveNodeDragAnchor])

  const applyNodeChangeBatch = useCallback(
    (changes: WorkspaceNodeChange[]) => {
      const { isDragging: wasDragging, exclusiveAnchorNodeId: exclusiveAnchorId } =
        readInteraction().nodeDrag
      const filteredChanges = changes
        .filter(
          change =>
            change.type !== 'add' && change.type !== 'replace' && change.type !== 'dimensions',
        )
        .filter(change => {
          if (!exclusiveAnchorId) {
            return true
          }

          return change.type !== 'position' || change.id === exclusiveAnchorId
        })

      if (!filteredChanges.length) {
        return
      }

      const removedIds = new Set(
        filteredChanges.filter(change => change.type === 'remove').map(change => change.id),
      )
      const positionChanges = filteredChanges.filter(
        (change): change is NodePositionChange =>
          change.type === 'position' && !removedIds.has(change.id),
      )
      const isDraggingThisFrame = positionChanges.some(change => change.dragging !== false)
      const isRelease = wasDragging && !isDraggingThisFrame

      // The base is read from the stores when the batch runs (S6, PR 4). A drag frame and a release
      // compute from the live view, what React Flow shows now; every other batch from the
      // committed view, so a live overlay that no gesture of this hook owns never reaches it.
      const committedNodes = decorateCommittedNodes(readDocument().nodes)
      const currentNodes =
        isDraggingThisFrame || isRelease
          ? applyLiveNodes(committedNodes, readInteraction().liveNodes)
          : committedNodes
      if (removedIds.size > 0) {
        removedIds.forEach(removedId => {
          clearAgentLaunchToken(removedId)
        })

        currentNodes.forEach(node => {
          if (!removedIds.has(node.id)) {
            return
          }

          if (resolvedRuntimeSessionId(node.data)) {
            cleanupNodeRuntimeArtifacts(node.id, resolvedRuntimeSessionId(node.data))
            void killUnownedNodeRuntime(node).catch(() => undefined)
          }
        })
      }

      const survivingNodes = currentNodes.filter(node => !removedIds.has(node.id))
      const nonRemoveChanges = filteredChanges.filter(change => change.type !== 'remove')

      let nextNodes = applyNodeChanges<Node<TerminalNodeData>>(nonRemoveChanges, survivingNodes)

      const settledPositionChanges: NodePositionChange[] = filteredChanges.filter(
        (change): change is NodePositionChange =>
          change.type === 'position' &&
          change.dragging === false &&
          change.position !== undefined &&
          !removedIds.has(change.id),
      )

      if (!wasDragging && isDraggingThisFrame) {
        nodeDragSession.beginNodeDragSession(currentNodes)
      }

      // What a release writes besides the windows, and the baseline it compares them with: both are
      // gone once the session ends.
      let releaseBaseline: ReadonlyMap<string, { x: number; y: number }> | null = null
      let releaseSpaceRects: ReturnType<typeof nodeDragSession.endNodeDragSession> = null
      if (isRelease) {
        nextNodes = nodeDragSession.applyPendingReleaseProjection(nextNodes)
        releaseBaseline = readInteraction().nodeDrag.baselinePositions
        releaseSpaceRects = nodeDragSession.endNodeDragSession()
      }

      if (settledPositionChanges.length > 0) {
        if (!wasDragging) {
          nextNodes = nextNodes.map(node => {
            const settledChange = settledPositionChanges.find(change => change.id === node.id)
            if (!settledChange || !settledChange.position) {
              return node
            }

            const resolved = normalizePosition(node.id, settledChange.position, {
              width: node.data.width,
              height: node.data.height,
            })

            return {
              ...node,
              position: resolved,
            }
          })
        }
      }

      const anchorChange = positionChanges.find(change => change.position !== undefined) ?? null

      if (isDraggingThisFrame) {
        const draggingIds = positionChanges
          .filter(change => change.dragging !== false)
          .map(change => change.id)
        const draggedNodeIds = [...new Set(draggingIds)]
        const { pointerAnchor } = readInteraction().nodeDrag

        const desiredDraggedPositionById = new Map<string, { x: number; y: number }>()
        for (const nodeId of draggedNodeIds) {
          const node = nextNodes.find(candidate => candidate.id === nodeId)
          if (!node) {
            continue
          }

          desiredDraggedPositionById.set(nodeId, {
            x: node.position.x,
            y: node.position.y,
          })
        }

        const anchorNodeId =
          positionChanges.find(change => change.dragging !== false && change.position !== undefined)
            ?.id ?? draggedNodeIds[0]

        const dropFlowPoint =
          draggedNodeIds.length === 1 &&
          pointerAnchor?.nodeId === draggedNodeIds[0] &&
          desiredDraggedPositionById.get(draggedNodeIds[0])
            ? (() => {
                const anchor = pointerAnchor!
                const desired = desiredDraggedPositionById.get(draggedNodeIds[0])!
                return { x: desired.x + anchor.offset.x, y: desired.y + anchor.offset.y }
              })()
            : null

        const prevAnchor = anchorChange
          ? (currentNodes.find(node => node.id === anchorChange.id) ?? null)
          : null
        const anchorIsSelected = prevAnchor?.selected === true
        nextNodes = nodeDragSession.projectNodeDrag({
          currentNodes: nextNodes,
          draggedNodeIds,
          desiredDraggedPositionById,
          dropFlowPoint,
          anchorNodeId,
          anchorIsSelected,
        }).nextNodes
      }

      // A release ends the gesture, also one with no position change (a select or remove batch
      // that arrives mid-drag): the session is gone, so what React Flow sends next begins a new
      // one instead of continuing without a baseline.
      if (positionChanges.length > 0 || isRelease) {
        setNodeDragging(isDraggingThisFrame)
      }

      if (exclusiveAnchorId && positionChanges.length > 0 && !isDraggingThisFrame) {
        clearExclusiveAnchor()
      }

      if (!readInteraction().nodeDrag.isDragging) {
        nextNodes = applyPendingScrollbacks(nextNodes)
      }

      nextNodes = removeNodesAndUnlink(nextNodes, removedIds)

      const shouldSyncLayout = filteredChanges.some(change => {
        if (change.type === 'remove') {
          return true
        }

        if (change.type === 'position') {
          return change.dragging === false
        }

        return true
      })

      if (filteredChanges.some(change => change.type === 'select' || change.type === 'remove')) {
        // Publish selection in the same transaction as the node change. Mirroring
        // React Flow's later SelectionListener effect can replay an older selection
        // after controlled nodes have already changed, creating a feedback loop.
        // React Flow's select changes are ignored while a marquee session is live: the marquee's
        // owner decides the selection until it settles.
        if (readInteraction().selectionDraft === null) {
          selectionCommands.setNodeIds(nextNodes.filter(node => node.selected).map(node => node.id))
        }
      }
      // A drag frame publishes the gesture's windows, a release writes them (and the Space frames)
      // in one commit and then ends the overlay, and any other batch writes what it does to the
      // document: its removals and settled moves. A batch that changes no window this canvas holds
      // writes nothing, whatever its kind, and a select batch writes no document at all.
      const changesHeldNode = filteredChanges.some(change =>
        currentNodes.some(node => node.id === change.id),
      )
      if (isRelease) {
        // The document first, the overlay after it, in this one block: a render between the two
        // shows the overlay over the released nodes, never the nodes before the drag. The write
        // applies the entries of the windows the store still holds and nothing else, so a release
        // of windows that are all gone from here writes nothing; it still ends the gesture.
        // The windows the batch releases are the gesture's wherever they end, even back on their
        // baseline after a move from elsewhere.
        const releaseEntries = new Map(toLiveNodes(nextNodes, releaseBaseline, committedNodes))
        for (const change of positionChanges) {
          const released = nextNodes.find(node => node.id === change.id)
          if (released && !releaseEntries.has(change.id)) {
            releaseEntries.set(change.id, {
              position: { x: released.position.x, y: released.position.y },
              dragging: false,
            })
          }
        }
        onNodesRelease({
          liveNodes: releaseEntries,
          removedIds,
          spaceRects: releaseSpaceRects,
        })
        endLiveNodes()
      } else if (changesHeldNode && isDraggingThisFrame) {
        onNodesChange(
          toLiveNodes(nextNodes, readInteraction().nodeDrag.baselinePositions, committedNodes),
        )
      } else if (changesHeldNode) {
        // What the batch does to the document: removals, and the windows a settled move placed at
        // the position resolved above. A select batch does neither and writes nothing; its
        // selection went to the canvas store already.
        const settledPositions = new Map<string, LiveNode>()
        for (const change of settledPositionChanges) {
          const settled = nextNodes.find(node => node.id === change.id)
          if (settled) {
            settledPositions.set(settled.id, {
              position: { x: settled.position.x, y: settled.position.y },
            })
          }
        }
        if (removedIds.size > 0 || settledPositions.size > 0) {
          onNodesCommit({ removedIds, settledPositions })
        }
      }
      if (removedIds.size > 0) {
        const survivingIds = new Set(nextNodes.map(node => node.id))
        publishWorkspaceNodesClosed(
          currentNodes
            .filter(node => removedIds.has(node.id) && !survivingIds.has(node.id))
            .map(node => node.id),
        )
      }
      if (shouldSyncLayout) {
        window.dispatchEvent(new Event(TERMINAL_LAYOUT_SYNC_EVENT))
      }
    },
    [
      applyPendingScrollbacks,
      clearAgentLaunchToken,
      clearExclusiveAnchor,
      nodeDragSession,
      normalizePosition,
      onNodesCommit,
      onNodesChange,
      onNodesRelease,
      selectionCommands,
      readDocument,
      readInteraction,
      decorateCommittedNodes,
      endLiveNodes,
      setNodeDragging,
    ],
  )

  const flushPendingContinuousDragChanges = useCallback(
    (flushedAt: number = resolveNow()) => {
      const pendingChanges = pendingContinuousDragChangesRef.current
      pendingContinuousDragChangesRef.current = null
      pendingContinuousDragFrameRef.current = null

      if (!pendingChanges) {
        return
      }

      lastContinuousDragFlushAtRef.current = flushedAt
      applyNodeChangeBatch(pendingChanges)
    },
    [applyNodeChangeBatch],
  )

  const cancelPendingContinuousDragFrame = useCallback(() => {
    if (pendingContinuousDragFrameRef.current === null) {
      return
    }

    window.cancelAnimationFrame(pendingContinuousDragFrameRef.current)
    pendingContinuousDragFrameRef.current = null
  }, [])

  const scheduleContinuousDragFrame = useCallback(() => {
    if (pendingContinuousDragFrameRef.current !== null) {
      return
    }

    if (typeof window.requestAnimationFrame !== 'function') {
      flushPendingContinuousDragChanges()
      return
    }

    pendingContinuousDragFrameRef.current = window.requestAnimationFrame(now => {
      pendingContinuousDragFrameRef.current = null
      const pendingChanges = pendingContinuousDragChangesRef.current
      if (!pendingChanges) {
        return
      }

      const minFrameMs = resolveContinuousDragMinFrameMs(pendingChanges)
      if (
        minFrameMs > 0 &&
        lastContinuousDragFlushAtRef.current > 0 &&
        now - lastContinuousDragFlushAtRef.current < minFrameMs
      ) {
        scheduleContinuousDragFrame()
        return
      }

      flushPendingContinuousDragChanges(now)
    })
  }, [flushPendingContinuousDragChanges])

  const scheduleContinuousDragChanges = useCallback(
    (changes: ContinuousDragPositionChange[]) => {
      pendingContinuousDragChangesRef.current = mergeContinuousDragPositionChanges(
        pendingContinuousDragChangesRef.current,
        changes,
      )
      scheduleContinuousDragFrame()
    },
    [scheduleContinuousDragFrame],
  )

  const discardPendingContinuousDrag = useCallback(() => {
    cancelPendingContinuousDragFrame()
    pendingContinuousDragChangesRef.current = null
  }, [cancelPendingContinuousDragFrame])

  useEffect(() => discardPendingContinuousDrag, [discardPendingContinuousDrag])

  // The canvas is not keyed by workspace. A drag that was live when the user switched cannot be
  // finished here, and React Flow may never send its release, so the next workspace's drag must
  // not start as a continuation of it (`wasDragging` would skip its session).
  useLayoutEffect(() => () => endNodeDragGesture(), [endNodeDragGesture])

  // React Flow aborts a node-handle drag when the window it grabbed leaves its node lookup, and
  // sends no release after it. The removal arrives as a write from elsewhere, not as a change
  // batch, so only a reaction to the committed nodes sees it when it happens; the next batch would
  // be the user's next click, which would act as the release. The gesture ends here with nothing
  // written: no window reaches the document, as for any other drag that does not finish.
  const abortDragIfGrabbedWindowGone = useCallback(
    (nodes: readonly Node<TerminalNodeData>[]) => {
      const { isDragging, pointerAnchor } = readInteraction().nodeDrag
      if (!isDragging) {
        return
      }

      const grabbedNodeId = resolveGrabbedNodeId(pointerAnchor, readInteraction().liveNodes)
      if (grabbedNodeId === null || nodes.some(node => node.id === grabbedNodeId)) {
        return
      }

      // A frame still waiting for its animation frame must not start the gesture again.
      discardPendingContinuousDrag()
      setNodeDragging(false)
      clearExclusiveAnchor()
      nodeDragSession.clearDragStartSpaceSelection()
      nodeDragSession.endNodeDragSession()
      endLiveNodes()
    },
    [
      clearExclusiveAnchor,
      discardPendingContinuousDrag,
      endLiveNodes,
      nodeDragSession,
      readInteraction,
      setNodeDragging,
    ],
  )

  const applyChanges = useCallback(
    (changes: WorkspaceNodeChange[]) => {
      const continuousDragChanges = toContinuousDragPositionChanges(changes)
      if (continuousDragChanges) {
        scheduleContinuousDragChanges(continuousDragChanges)
        return
      }

      if (pendingContinuousDragChangesRef.current) {
        cancelPendingContinuousDragFrame()
        flushPendingContinuousDragChanges()
      }

      applyNodeChangeBatch(changes)
    },
    [
      applyNodeChangeBatch,
      cancelPendingContinuousDragFrame,
      flushPendingContinuousDragChanges,
      scheduleContinuousDragChanges,
    ],
  )
  return { applyChanges, abortDragIfGrabbedWindowGone }
}
