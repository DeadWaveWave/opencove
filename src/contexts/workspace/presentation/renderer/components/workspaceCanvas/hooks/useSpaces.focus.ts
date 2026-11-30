import { useCallback, useEffect, useRef } from 'react'
import { getViewportForBounds, useStoreApi, type Node, type ReactFlowInstance } from '@xyflow/react'
import type { FocusNodeTargetZoom } from '@contexts/settings/domain/agentSettings'
import type { TerminalNodeData } from '../../../types'
import { computeSpaceRectFromNodes } from '../../../utils/spaceLayout'
import { resolveWorkspaceCanvasViewportAnimation } from '../helpers'
import { useCanvasCollapseStore } from '../../../store/useCanvasCollapseStore'
import { EMPTY_CANVAS_COLLAPSE } from '../../../utils/canvasCollapse'
import { resolveSpaceDisplayRect } from '../collapse/spacePresentation'
import { fitCanvasPresentation } from '../collapse/fitCanvasPresentation'
import {
  useCanvasDocumentCommands,
  useCanvasUiCommands,
  useReadCanvasDocument,
} from '../../../store/canvasStoreContext'

const DEFAULT_VIEWPORT_WIDTH = 1440
const DEFAULT_VIEWPORT_HEIGHT = 900

export function useWorkspaceCanvasSpaceFocus({
  workspaceId,
  activeSpaceId,
  focusNodeTargetZoom,
  reactFlow,
}: {
  workspaceId: string
  activeSpaceId: string | null
  focusNodeTargetZoom: FocusNodeTargetZoom
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>>
}): {
  activateSpace: (spaceId: string) => void
  activateAllSpaces: () => void
  setActiveSpaceIdFromNodeNavigation: (spaceId: string | null) => void
  focusSpaceInViewport: (spaceId: string) => boolean
  focusAllInViewport: () => void
} {
  const ui = useCanvasUiCommands()
  const readDocument = useReadCanvasDocument()
  const { setActiveSpace } = useCanvasDocumentCommands()
  // The size of the canvas and its zoom limits are read when a command runs, never subscribed to:
  // a resize renders no hook of `WorkspaceCanvasInner` (S9 of #647).
  const flowStore = useStoreApi()
  const lastAppliedWorkspaceIdRef = useRef<string | null>(null)
  const lastAppliedActiveSpaceIdRef = useRef<string | null | undefined>(undefined)
  const skipNextActiveSpaceViewportFocusRef = useRef(false)

  const focusSpaceInViewport = useCallback(
    (spaceId: string): boolean => {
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
        viewportMinZoom,
        maxZoom,
        0.16,
      )

      void reactFlow.setViewport(nextViewport, {
        ...resolveWorkspaceCanvasViewportAnimation(220),
      })
      return true
    },
    [flowStore, focusNodeTargetZoom, readDocument, reactFlow, workspaceId],
  )

  const focusAllInViewport = useCallback((): void => {
    const document = readDocument()
    if (document.nodes.length === 0 && document.spaces.length === 0) {
      return
    }

    fitCanvasPresentation(
      reactFlow,
      document.nodes,
      document.spaces,
      useCanvasCollapseStore.getState().workspaces[workspaceId] ?? EMPTY_CANVAS_COLLAPSE,
      {
        padding: 0.16,
        ...resolveWorkspaceCanvasViewportAnimation(220),
      },
    )
  }, [readDocument, reactFlow, workspaceId])

  const activateSpace = useCallback(
    (spaceId: string): void => {
      const targetSpace = readDocument().spaces.find(space => space.id === spaceId) ?? null
      if (!targetSpace || targetSpace.parentSpaceId) {
        return
      }

      ui.cancelSpaceRename()
      if (activeSpaceId === spaceId) {
        focusSpaceInViewport(spaceId)
        return
      }

      setActiveSpace(spaceId)
    },
    [activeSpaceId, focusSpaceInViewport, readDocument, setActiveSpace, ui],
  )

  const activateAllSpaces = useCallback((): void => {
    ui.cancelSpaceRename()
    if (activeSpaceId === null) {
      focusAllInViewport()
      return
    }

    setActiveSpace(null)
  }, [activeSpaceId, focusAllInViewport, setActiveSpace, ui])

  const setActiveSpaceIdFromNodeNavigation = useCallback(
    (spaceId: string | null): void => {
      const targetSpace = spaceId
        ? (readDocument().spaces.find(space => space.id === spaceId) ?? null)
        : null
      const nextSpaceId = targetSpace && !targetSpace.parentSpaceId ? targetSpace.id : null
      if (activeSpaceId === nextSpaceId) {
        return
      }

      skipNextActiveSpaceViewportFocusRef.current = true
      setActiveSpace(nextSpaceId)
    },
    [activeSpaceId, readDocument, setActiveSpace],
  )

  useEffect(() => {
    if (lastAppliedWorkspaceIdRef.current !== workspaceId) {
      lastAppliedWorkspaceIdRef.current = workspaceId
      lastAppliedActiveSpaceIdRef.current = undefined
    }

    const previousActiveSpaceId = lastAppliedActiveSpaceIdRef.current

    if (previousActiveSpaceId === undefined) {
      lastAppliedActiveSpaceIdRef.current = activeSpaceId
      return
    }

    if (previousActiveSpaceId === activeSpaceId) {
      return
    }

    lastAppliedActiveSpaceIdRef.current = activeSpaceId

    if (skipNextActiveSpaceViewportFocusRef.current) {
      skipNextActiveSpaceViewportFocusRef.current = false
      return
    }

    if (activeSpaceId) {
      focusSpaceInViewport(activeSpaceId)
      return
    }

    if (
      previousActiveSpaceId &&
      !readDocument().spaces.some(space => space.id === previousActiveSpaceId)
    ) {
      return
    }

    focusAllInViewport()
  }, [activeSpaceId, focusAllInViewport, focusSpaceInViewport, readDocument, workspaceId])

  return {
    activateSpace,
    activateAllSpaces,
    setActiveSpaceIdFromNodeNavigation,
    focusSpaceInViewport,
    focusAllInViewport,
  }
}
