import { useCallback, useEffect, useRef } from 'react'
import { useStoreApi, type Node, type ReactFlowInstance } from '@xyflow/react'
import type { TerminalNodeData } from '../../../types'
import type { SelectionDraftState } from '../types'
import { isPointInsideRect } from './useSpaceOwnership.helpers'
import { applySelectionDraft } from './useSelectionDraft.helpers'
import {
  getPresentedNodeSize,
  projectCanvasInteractionLayout,
} from '../../../utils/canvasInteractionLayout'
import { readCanvasInteractionState } from './useNodeDragSession.collapse'
import {
  useCanvasInteractionCommands,
  useCanvasSelectionCommands,
  useCanvasUiCommands,
  useReadCanvasDocument,
  useReadCanvasInteraction,
  useReadCanvasSelection,
} from '../../../store/canvasStoreContext'

interface UseSelectionDraftParams {
  workspaceId?: string
  readIsTrackpadCanvasMode: () => boolean
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>>
}

export function useWorkspaceCanvasSelectionDraft({
  workspaceId,
  readIsTrackpadCanvasMode,
  reactFlow,
}: UseSelectionDraftParams): {
  handleCanvasPointerDownCapture: (event: React.PointerEvent<HTMLDivElement>) => void
  handleCanvasPointerMoveCapture: (event: React.PointerEvent<HTMLDivElement>) => void
  handleCanvasPointerUpCapture: (event?: { clientX: number; clientY: number }) => boolean
} {
  const ui = useCanvasUiCommands()
  const readSelection = useReadCanvasSelection()
  const readDocument = useReadCanvasDocument()
  const selection = useCanvasSelectionCommands()
  const readInteraction = useReadCanvasInteraction()
  const { startSelectionDraft, updateSelectionDraft, settleSelectionDraft, endSelectionDraft } =
    useCanvasInteractionCommands()

  const cancelSelectionOnWindowBlur = !(
    typeof window !== 'undefined' && window.opencoveApi?.meta?.isTest === true
  )
  const pendingSelectionFrameRef = useRef<number | null>(null)
  const pendingSelectionUiFrameRef = useRef<number | null>(null)
  // The pointer between two animation frames. The session in the store moves once per frame; the
  // pointer is this hook's own memory until then, and the session it describes is the one the
  // reads below build from both.
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null)
  const removeGlobalPointerListenersRef = useRef<(() => void) | null>(null)
  const reactFlowStore = useStoreApi()

  const readSession = useCallback((): Readonly<SelectionDraftState> | null => {
    const session = readInteraction().selectionDraft
    const pointer = pendingPointerRef.current
    return session !== null && session.phase === 'active' && pointer !== null
      ? { ...session, currentX: pointer.x, currentY: pointer.y }
      : session
  }, [readInteraction])

  const applyDraftSelection = useCallback(
    (draft: Readonly<SelectionDraftState>, options?: { deriveDragSurfaceMode?: boolean }) => {
      const { nodes, spaces } = readDocument()
      applySelectionDraft({
        draft,
        reactFlow,
        nodes,
        spaces,
        collapseState: readCanvasInteractionState(workspaceId),
        selection,
        deriveDragSurfaceMode: options?.deriveDragSurfaceMode === true,
      })
    },
    [reactFlow, readDocument, selection, workspaceId],
  )

  const detachGlobalPointerListeners = useCallback(() => {
    removeGlobalPointerListenersRef.current?.()
    removeGlobalPointerListenersRef.current = null
  }, [])

  const cancelPendingFrames = useCallback(() => {
    if (pendingSelectionFrameRef.current !== null) {
      window.cancelAnimationFrame(pendingSelectionFrameRef.current)
      pendingSelectionFrameRef.current = null
    }

    if (pendingSelectionUiFrameRef.current !== null) {
      window.cancelAnimationFrame(pendingSelectionUiFrameRef.current)
      pendingSelectionUiFrameRef.current = null
    }
  }, [])

  const finalizeSelectionDraft = useCallback(
    (pointer?: { clientX: number; clientY: number }) => {
      const draft = readSession()
      if (!draft || draft.phase !== 'active') {
        return false
      }

      detachGlobalPointerListeners()
      cancelPendingFrames()
      pendingPointerRef.current = null

      const current = pointer
        ? { currentX: pointer.clientX, currentY: pointer.clientY }
        : { currentX: draft.currentX, currentY: draft.currentY }
      const width = Math.abs(current.currentX - draft.startX)
      const height = Math.abs(current.currentY - draft.startY)
      if (width < 8 || height < 8) {
        endSelectionDraft()

        const shouldClearSelection =
          !draft.toggleSelection &&
          draft.startSpaceId === null &&
          (draft.selectedNodeIdsAtStart.length > 0 || draft.selectedSpaceIdsAtStart.length > 0)

        if (shouldClearSelection) {
          selection.clear()
          reactFlowStore.setState({
            nodesSelectionActive: false,
          } as unknown as Parameters<typeof reactFlowStore.setState>[0])
        }

        return false
      }

      // The session settles for two frames: the overlay is gone, and React Flow's own select batches
      // for the same pointer are still ignored.
      settleSelectionDraft(current)
      const settled = readInteraction().selectionDraft
      if (!settled) {
        return false
      }

      applyDraftSelection(settled, { deriveDragSurfaceMode: true })
      reactFlowStore.setState({
        nodesSelectionActive: readSelection().nodeIds.length > 0,
      } as unknown as Parameters<typeof reactFlowStore.setState>[0])

      window.requestAnimationFrame(() => {
        if (readInteraction().selectionDraft === settled) {
          applyDraftSelection(settled)
        }

        window.requestAnimationFrame(() => {
          endSelectionDraft(settled)
        })
      })

      return true
    },
    [
      applyDraftSelection,
      cancelPendingFrames,
      detachGlobalPointerListeners,
      endSelectionDraft,
      reactFlowStore,
      readInteraction,
      readSelection,
      readSession,
      selection,
      settleSelectionDraft,
    ],
  )

  const registerGlobalPointerListeners = useCallback(() => {
    if (removeGlobalPointerListenersRef.current) {
      return
    }

    const handleGlobalPointerUp = (event: PointerEvent) => {
      const draft = readInteraction().selectionDraft
      if (!draft || draft.phase !== 'active' || draft.pointerId !== event.pointerId) {
        return
      }

      finalizeSelectionDraft(event)
    }

    const handleGlobalPointerCancel = (event?: PointerEvent | Event) => {
      const draft = readInteraction().selectionDraft
      if (event instanceof PointerEvent && draft && draft.pointerId !== event.pointerId) {
        return
      }

      detachGlobalPointerListeners()
      cancelPendingFrames()
      pendingPointerRef.current = null

      // A settling session ends with its own frames.
      if (draft?.phase === 'active') {
        endSelectionDraft(draft)
      }
    }

    window.addEventListener('pointerup', handleGlobalPointerUp, true)
    window.addEventListener('pointercancel', handleGlobalPointerCancel, true)
    if (cancelSelectionOnWindowBlur) {
      window.addEventListener('blur', handleGlobalPointerCancel)
    }

    removeGlobalPointerListenersRef.current = () => {
      window.removeEventListener('pointerup', handleGlobalPointerUp, true)
      window.removeEventListener('pointercancel', handleGlobalPointerCancel, true)
      if (cancelSelectionOnWindowBlur) {
        window.removeEventListener('blur', handleGlobalPointerCancel)
      }
    }
  }, [
    cancelPendingFrames,
    cancelSelectionOnWindowBlur,
    detachGlobalPointerListeners,
    endSelectionDraft,
    finalizeSelectionDraft,
    readInteraction,
  ])

  // The session belongs to the workspace's store. The cleanup runs for the store the hook leaves
  // (a switch) and at unmount: it detaches the listeners and ends that store's session.
  useEffect(() => {
    return () => {
      detachGlobalPointerListeners()
      cancelPendingFrames()
      pendingPointerRef.current = null
      endSelectionDraft()
    }
  }, [cancelPendingFrames, detachGlobalPointerListeners, endSelectionDraft])

  const scheduleSelectionDraftUiUpdate = useCallback(() => {
    if (pendingSelectionUiFrameRef.current !== null) {
      return
    }

    pendingSelectionUiFrameRef.current = window.requestAnimationFrame(() => {
      pendingSelectionUiFrameRef.current = null

      const pointer = pendingPointerRef.current
      if (pointer) {
        updateSelectionDraft({ currentX: pointer.x, currentY: pointer.y })
      }
    })
  }, [updateSelectionDraft])

  const handleCanvasPointerDownCapture = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const canStartBoxSelection = readIsTrackpadCanvasMode() || event.shiftKey

      if (event.button !== 0 || !canStartBoxSelection) {
        return
      }

      if (!(event.target instanceof Element)) {
        return
      }

      if (event.target.closest('.react-flow__node')) {
        return
      }

      if (event.target.closest('.react-flow__nodesselection-rect')) {
        return
      }

      if (event.target.closest('.workspace-space-region--selected')) {
        return
      }

      if (
        event.target.closest('.workspace-space-region__drag-handle') ||
        event.target.closest('.workspace-space-region__label-group') ||
        event.target.closest('.workspace-far-space-label') ||
        event.target.closest('.workspace-space-region__label-input') ||
        event.target.closest('.workspace-space-region__menu')
      ) {
        return
      }

      if (
        !event.target.closest('.react-flow__pane') &&
        !event.target.closest('.react-flow__renderer') &&
        !event.target.closest('.react-flow__background')
      ) {
        return
      }

      const startFlow = reactFlow.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      })

      const selectedNodes = reactFlow
        .getNodes()
        .filter(node => node.selected && !node.data.collapsePresentation?.spaceHidden)

      const pointerInsideSelectedNode = selectedNodes.some(node =>
        isPointInsideRect(startFlow, {
          x: node.position.x,
          y: node.position.y,
          ...getPresentedNodeSize(node.data),
        }),
      )

      if (pointerInsideSelectedNode) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      const interaction = projectCanvasInteractionLayout(
        reactFlow.getNodes(),
        readDocument().spaces,
        readCanvasInteractionState(workspaceId),
      )
      const startSpace = interaction.spaces.find(space => {
        if (!space.rect) {
          return false
        }

        const hitArea = {
          x: space.rect.x + 12,
          y: space.rect.y + 12,
          width: Math.max(0, space.rect.width - 24),
          height: Math.max(0, space.rect.height - 24),
        }

        return isPointInsideRect(startFlow, hitArea)
      })

      detachGlobalPointerListeners()
      pendingPointerRef.current = null
      startSelectionDraft({
        startX: event.clientX,
        startY: event.clientY,
        currentX: event.clientX,
        currentY: event.clientY,
        pointerId: event.pointerId,
        toggleSelection: event.shiftKey,
        selectedNodeIdsAtStart: selectedNodes.map(node => node.id),
        selectedSpaceIdsAtStart: [...readSelection().spaceIds],
        startSpaceId: startSpace?.id ?? null,
        phase: 'active',
      })
      registerGlobalPointerListeners()
      ui.closeContextMenu()
    },
    [
      detachGlobalPointerListeners,
      readIsTrackpadCanvasMode,
      reactFlow,
      readDocument,
      readSelection,
      registerGlobalPointerListeners,
      startSelectionDraft,
      ui,
      workspaceId,
    ],
  )

  const scheduleDraftSelectionUpdate = useCallback(() => {
    if (pendingSelectionFrameRef.current !== null) {
      return
    }

    pendingSelectionFrameRef.current = window.requestAnimationFrame(() => {
      pendingSelectionFrameRef.current = null
      const latestDraft = readSession()
      if (!latestDraft || latestDraft.phase !== 'active') {
        return
      }

      const width = Math.abs(latestDraft.currentX - latestDraft.startX)
      const height = Math.abs(latestDraft.currentY - latestDraft.startY)
      if (width < 8 || height < 8) {
        return
      }

      applyDraftSelection(latestDraft)
    })
  }, [applyDraftSelection, readSession])

  const handleCanvasPointerMoveCapture = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const draft = readInteraction().selectionDraft
      if (!draft || draft.phase !== 'active') {
        return
      }

      if (event.buttons === 0) {
        finalizeSelectionDraft({ clientX: event.clientX, clientY: event.clientY })
        return
      }

      event.preventDefault()
      event.stopPropagation()

      pendingPointerRef.current = { x: event.clientX, y: event.clientY }
      scheduleDraftSelectionUpdate()
      scheduleSelectionDraftUiUpdate()
    },
    [
      finalizeSelectionDraft,
      scheduleDraftSelectionUpdate,
      scheduleSelectionDraftUiUpdate,
      readInteraction,
    ],
  )

  const handleCanvasPointerUpCapture = useCallback(
    (event?: { clientX: number; clientY: number }) => finalizeSelectionDraft(event),
    [finalizeSelectionDraft],
  )

  return {
    handleCanvasPointerDownCapture,
    handleCanvasPointerMoveCapture,
    handleCanvasPointerUpCapture,
  }
}
