import React from 'react'
import type { Edge, Node, ReactFlowInstance } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceSpaceRect } from '../../../types'
import { useReadCanvasDocument, useReadCanvasInteraction } from '../../../store/canvasStoreContext'
import type { WorkspaceCanvasQuickPreviewState } from '../types'
import { useCanvasNodeWriter } from './useCanvasNodeWriter'
import type { ExplorerPlacementPx } from './useSpaceExplorer.placement'
import type { WorkspaceCanvasNodeDragSession } from './useNodeDragSession'

type ResolveQuickPreviewState = (
  spaceId: string,
  uri: string,
  options?: { explorerPlacementPx?: ExplorerPlacementPx },
) => Promise<WorkspaceCanvasQuickPreviewState | null>

type MaterializePreviewState = (
  preview: WorkspaceCanvasQuickPreviewState,
  options: {
    focusViewportOnCreate: boolean
    isRequestCurrent: () => boolean
    usePreviewRectAsAnchor?: boolean
  },
) => Promise<Node<TerminalNodeData> | null>

export function useWorkspaceCanvasSpaceExplorerQuickPreviewActions(options: {
  beginTransientRequest: () => number
  isTransientRequestCurrent: (sequence: number) => boolean
  resolveQuickPreviewState: ResolveQuickPreviewState
  materializePreviewState: MaterializePreviewState
  /** The preview as it is when a command runs: the commands do not close over the state. */
  readQuickPreview: () => WorkspaceCanvasQuickPreviewState | null
  setQuickPreview: (next: WorkspaceCanvasQuickPreviewState | null) => void
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>, Edge>
  nodeDragSession: Pick<
    WorkspaceCanvasNodeDragSession,
    'clearNodeDragProjection' | 'projectNodeDrag' | 'endNodeDragSession' | 'beginNodeDragSession'
  >
  finalizeDraggedNodeDrop: (input: {
    draggedNodeIds: string[]
    draggedNodePositionById: Map<string, { x: number; y: number }>
    dragStartNodePositionById: Map<string, { x: number; y: number }>
    dragStartAllNodePositionById?: Map<string, { x: number; y: number }>
    dragStartSpaceRectById?: Map<string, WorkspaceSpaceRect>
    dropFlowPoint: { x: number; y: number }
    fallbackNodes: Node<TerminalNodeData>[]
    spaceRectOverrideById?: ReadonlyMap<string, WorkspaceSpaceRect> | null
  }) => void
}): {
  previewFileInSpace: (
    spaceId: string,
    uri: string,
    options?: { explorerPlacementPx?: ExplorerPlacementPx },
  ) => void
  openFileInSpace: (
    spaceId: string,
    uri: string,
    options?: { explorerPlacementPx?: ExplorerPlacementPx },
  ) => void
  materializeQuickPreview: () => void
  beginQuickPreviewDrag: (event: React.MouseEvent<HTMLElement>) => void
} {
  // Each callback below depends on the members it uses, not on the options object, which is a new
  // one on every render: the explorer's commands keep their identity through a render of the canvas.
  const {
    beginTransientRequest,
    isTransientRequestCurrent,
    resolveQuickPreviewState,
    materializePreviewState,
    readQuickPreview,
    setQuickPreview,
    reactFlow,
    nodeDragSession,
    finalizeDraggedNodeDrop,
  } = options
  const readDocument = useReadCanvasDocument()
  const readInteraction = useReadCanvasInteraction()
  const { updateNodes } = useCanvasNodeWriter()
  const previewFileInSpace = React.useCallback(
    (
      spaceId: string,
      uri: string,
      inputOptions?: {
        explorerPlacementPx?: ExplorerPlacementPx
      },
    ) => {
      const sequence = beginTransientRequest()
      void resolveQuickPreviewState(spaceId, uri, inputOptions).then(preview => {
        if (!isTransientRequestCurrent(sequence)) {
          return
        }

        setQuickPreview(preview)
      })
    },
    [beginTransientRequest, isTransientRequestCurrent, resolveQuickPreviewState, setQuickPreview],
  )

  const openFileInSpace = React.useCallback(
    (
      spaceId: string,
      uri: string,
      inputOptions?: {
        explorerPlacementPx?: ExplorerPlacementPx
      },
    ) => {
      const quickPreview = readQuickPreview()
      const existingPreview =
        quickPreview && quickPreview.spaceId === spaceId && quickPreview.uri === uri.trim()
          ? quickPreview
          : null
      const sequence = beginTransientRequest()
      setQuickPreview(null)

      void (async () => {
        const preview =
          existingPreview ?? (await resolveQuickPreviewState(spaceId, uri, inputOptions)) ?? null
        if (!preview || !isTransientRequestCurrent(sequence)) {
          return
        }

        const created = await materializePreviewState(preview, {
          focusViewportOnCreate: false,
          isRequestCurrent: () => isTransientRequestCurrent(sequence),
        })
        if (created && isTransientRequestCurrent(sequence)) {
          setQuickPreview(null)
        }
      })()
    },
    [
      beginTransientRequest,
      isTransientRequestCurrent,
      materializePreviewState,
      readQuickPreview,
      resolveQuickPreviewState,
      setQuickPreview,
    ],
  )

  const materializeQuickPreview = React.useCallback(() => {
    const quickPreview = readQuickPreview()
    if (!quickPreview) {
      return
    }

    const sequence = beginTransientRequest()
    setQuickPreview(null)
    void materializePreviewState(quickPreview, {
      focusViewportOnCreate: false,
      isRequestCurrent: () => isTransientRequestCurrent(sequence),
      usePreviewRectAsAnchor: false,
    })
  }, [
    beginTransientRequest,
    isTransientRequestCurrent,
    materializePreviewState,
    readQuickPreview,
    setQuickPreview,
  ])

  const beginQuickPreviewDrag = React.useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const preview = readQuickPreview()
      if (!preview) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      const startClient = { x: event.clientX, y: event.clientY }
      let latestClient = startClient
      let materializedNodeId: string | null = null
      let didCrossDragThreshold = false
      let released = false
      let cleanedUp = false
      let latestDraggedNodePositionById = new Map<string, { x: number; y: number }>()
      const sequence = beginTransientRequest()

      const clearDragProjection = () => {
        nodeDragSession.clearNodeDragProjection()
      }

      const syncNodePosition = () => {
        if (!materializedNodeId) {
          return
        }

        const zoom = reactFlow.getZoom() || 1
        const dx = (latestClient.x - startClient.x) / zoom
        const dy = (latestClient.y - startClient.y) / zoom
        const desiredPosition = {
          x: preview.rect.x + dx,
          y: preview.rect.y + dy,
        }
        const dropFlowPoint = reactFlow.screenToFlowPosition(latestClient)

        updateNodes(
          prevNodes => {
            const projected = nodeDragSession.projectNodeDrag({
              currentNodes: prevNodes,
              draggedNodeIds: [materializedNodeId!],
              desiredDraggedPositionById: new Map([[materializedNodeId!, desiredPosition]]),
              dropFlowPoint,
            })
            latestDraggedNodePositionById = projected.nextDraggedNodePositionById
            return projected.nextNodes
          },
          { syncLayout: false },
        )
      }

      const cleanup = () => {
        if (cleanedUp) {
          return
        }

        cleanedUp = true
        window.removeEventListener('mousemove', handleMouseMove, true)
        window.removeEventListener('mouseup', handleMouseUp, true)
      }

      const finalizeMaterializedDrag = () => {
        const {
          baselinePositions: dragStartNodePositionById,
          baselineSpaceRects: dragStartSpaceRectById,
        } = readInteraction().nodeDrag
        if (!materializedNodeId || !dragStartNodePositionById || !dragStartSpaceRectById) {
          clearDragProjection()
          nodeDragSession.endNodeDragSession()
          cleanup()
          return
        }

        const fallbackNode =
          readDocument().nodes.find(node => node.id === materializedNodeId) ?? null

        finalizeDraggedNodeDrop({
          draggedNodeIds: [materializedNodeId],
          draggedNodePositionById: latestDraggedNodePositionById,
          dragStartNodePositionById,
          dragStartAllNodePositionById: dragStartNodePositionById,
          dragStartSpaceRectById,
          dropFlowPoint: reactFlow.screenToFlowPosition(latestClient),
          fallbackNodes: fallbackNode ? [fallbackNode] : [],
        })
        nodeDragSession.endNodeDragSession()
        cleanup()
      }

      const materialize = async () => {
        const created = await materializePreviewState(preview, {
          focusViewportOnCreate: false,
          isRequestCurrent: () => isTransientRequestCurrent(sequence),
          usePreviewRectAsAnchor: true,
        })
        if (!created) {
          clearDragProjection()
          cleanup()
          return
        }

        materializedNodeId = created.id
        const { nodes } = readDocument()
        const materializedNode = nodes.find(node => node.id === created.id) ?? created
        nodeDragSession.beginNodeDragSession(nodes)
        latestDraggedNodePositionById = new Map([
          [
            materializedNode.id,
            {
              x: materializedNode.position.x,
              y: materializedNode.position.y,
            },
          ],
        ])
        if (isTransientRequestCurrent(sequence)) {
          setQuickPreview(null)
        }
        syncNodePosition()

        if (released) {
          finalizeMaterializedDrag()
        }
      }

      const handleMouseMove = (moveEvent: MouseEvent) => {
        latestClient = {
          x: moveEvent.clientX,
          y: moveEvent.clientY,
        }

        if (!didCrossDragThreshold) {
          const deltaX = latestClient.x - startClient.x
          const deltaY = latestClient.y - startClient.y
          if (Math.hypot(deltaX, deltaY) < 4) {
            return
          }

          didCrossDragThreshold = true
          void materialize()
          return
        }

        syncNodePosition()
      }

      const handleMouseUp = (upEvent: MouseEvent) => {
        latestClient = {
          x: upEvent.clientX,
          y: upEvent.clientY,
        }
        released = true

        if (!materializedNodeId) {
          cleanup()
          return
        }

        syncNodePosition()
        finalizeMaterializedDrag()
      }

      window.addEventListener('mousemove', handleMouseMove, true)
      window.addEventListener('mouseup', handleMouseUp, true)
    },
    [
      beginTransientRequest,
      finalizeDraggedNodeDrop,
      isTransientRequestCurrent,
      materializePreviewState,
      nodeDragSession,
      readQuickPreview,
      reactFlow,
      readDocument,
      readInteraction,
      setQuickPreview,
      updateNodes,
    ],
  )

  return {
    previewFileInSpace,
    openFileInSpace,
    materializeQuickPreview,
    beginQuickPreviewDrag,
  }
}
