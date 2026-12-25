import { useCallback } from 'react'
import { getViewportForBounds, useStoreApi, type Node, type ReactFlowInstance } from '@xyflow/react'
import type { FocusNodeTargetZoom } from '@contexts/settings/domain/agentSettings'
import type { TerminalNodeData } from '../../../types'
import { computeSpaceRectFromNodes } from '../../../utils/spaceLayout'
import { resolveWorkspaceCanvasViewportAnimation } from '../helpers'
import { useCanvasCollapseStore } from '../../../store/useCanvasCollapseStore'
import { EMPTY_CANVAS_COLLAPSE } from '../../../utils/canvasCollapse'
import { resolveSpaceDisplayRect } from '../collapse/spacePresentation'
import { fitCanvasPresentation } from '../collapse/fitCanvasPresentation'
import { useCanvasCamera } from '../canvasCamera'
import {
  useCanvasDocumentCommands,
  useCanvasUiCommands,
  useReadCanvasDocument,
} from '../../../store/canvasStoreContext'

const DEFAULT_VIEWPORT_WIDTH = 1440
const DEFAULT_VIEWPORT_HEIGHT = 900

export function useWorkspaceCanvasSpaceFocus({
  workspaceId,
  focusNodeTargetZoom,
  reactFlow,
}: {
  workspaceId: string
  focusNodeTargetZoom: FocusNodeTargetZoom
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>>
}): {
  activateSpace: (spaceId: string) => void
  activateAllSpaces: () => void
  setActiveSpaceIdFromNodeNavigation: (spaceId: string | null) => void
  focusSpaceInViewport: (spaceId: string, options?: { minZoom?: number }) => boolean
  focusAllInViewport: () => void
} {
  const ui = useCanvasUiCommands()
  const readDocument = useReadCanvasDocument()
  const { setActiveSpace } = useCanvasDocumentCommands()
  // The size of the canvas and its zoom limits are read when a command runs, never subscribed to:
  // a resize renders no hook of `WorkspaceCanvasInner` (S9 of #647).
  const flowStore = useStoreApi()
  // Every move of the camera made here goes through the check that its canvas is shown, so a move
  // that a callback makes after a switch does nothing (#821 item 5).
  const camera = useCanvasCamera(reactFlow)

  const focusSpaceInViewport = useCallback(
    (spaceId: string, options?: { minZoom?: number }): boolean => {
      const document = readDocument()
      const space = document.spaces.find(item => item.id === spaceId) ?? null
      if (!space) {
        return false
      }

      const rect =
        space.rect ??
        (() => {
          const nodeById = new Map(document.nodes.map(node => [node.id, node]))
          const ownedNodes = space.nodeIds
            .map(nodeId => nodeById.get(nodeId))
            .filter((node): node is Node<TerminalNodeData> => Boolean(node))

          if (ownedNodes.length === 0) {
            return null
          }

          return computeSpaceRectFromNodes(
            ownedNodes.map(node => ({
              x: node.position.x,
              y: node.position.y,
              width: node.data.width,
              height: node.data.height,
            })),
          )
        })()

      if (!rect) {
        return false
      }

      const {
        width: viewportWidth,
        height: viewportHeight,
        minZoom: viewportMinZoom,
        maxZoom: viewportMaxZoom,
      } = flowStore.getState()
      const width = viewportWidth > 0 ? viewportWidth : DEFAULT_VIEWPORT_WIDTH
      const height = viewportHeight > 0 ? viewportHeight : DEFAULT_VIEWPORT_HEIGHT
      const maxZoom = Math.max(viewportMinZoom, Math.min(viewportMaxZoom, focusNodeTargetZoom))
      const collapse =
        useCanvasCollapseStore.getState().workspaces[workspaceId] ?? EMPTY_CANVAS_COLLAPSE
      const bounds = resolveSpaceDisplayRect(spaceId, rect, document.spaces, collapse)
      const nextViewport = getViewportForBounds(
        bounds,
        width,
        height,
        Math.min(Math.max(viewportMinZoom, options?.minZoom ?? 0), maxZoom),
        maxZoom,
        0.16,
      )

      void camera.setViewport(nextViewport, {
        ...resolveWorkspaceCanvasViewportAnimation(220),
      })
      return true
    },
    [camera, flowStore, focusNodeTargetZoom, readDocument, workspaceId],
  )

  const focusAllInViewport = useCallback((): void => {
    const document = readDocument()
    if (document.nodes.length === 0 && document.spaces.length === 0) {
      return
    }

    fitCanvasPresentation(
      camera,
      document.nodes,
      document.spaces,
      useCanvasCollapseStore.getState().workspaces[workspaceId] ?? EMPTY_CANVAS_COLLAPSE,
      resolveWorkspaceCanvasViewportAnimation(220),
    )
  }, [camera, readDocument, workspaceId])

  // The camera moves for a command, never for the write of the active Space: the pills and the
  // shortcuts write the Space and fly in one call, the shell sends a request next to its own write,
  // and keyboard navigation writes only (#821 item 1).
  const activateSpace = useCallback(
    (spaceId: string): void => {
      const targetSpace = readDocument().spaces.find(space => space.id === spaceId) ?? null
      if (!targetSpace || targetSpace.parentSpaceId) {
        return
      }

      ui.cancelSpaceRename()
      setActiveSpace(spaceId)
      focusSpaceInViewport(spaceId)
    },
    [focusSpaceInViewport, readDocument, setActiveSpace, ui],
  )

  const activateAllSpaces = useCallback((): void => {
    ui.cancelSpaceRename()
    setActiveSpace(null)
    focusAllInViewport()
  }, [focusAllInViewport, setActiveSpace, ui])

  const setActiveSpaceIdFromNodeNavigation = useCallback(
    (spaceId: string | null): void => {
      const targetSpace = spaceId
        ? (readDocument().spaces.find(space => space.id === spaceId) ?? null)
        : null
      setActiveSpace(targetSpace && !targetSpace.parentSpaceId ? targetSpace.id : null)
    },
    [readDocument, setActiveSpace],
  )

  return {
    activateSpace,
    activateAllSpaces,
    setActiveSpaceIdFromNodeNavigation,
    focusSpaceInViewport,
    focusAllInViewport,
  }
}
