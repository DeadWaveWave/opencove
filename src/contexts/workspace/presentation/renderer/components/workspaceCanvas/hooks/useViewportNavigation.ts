import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import type { Edge, Node, ReactFlowInstance } from '@xyflow/react'
import type { TerminalNodeData } from '../../../types'
import { useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { focusNodeInViewport } from '../helpers'
import { clearWindowFocus, showWindowFocus } from '../view/windowSignals/windowFocus'
import { requestViewportNodeInputFocus } from '../requestViewportNodeInputFocus'
import type { CanvasFocusRequest } from '../types'

function focusRequestKey(workspaceId: string, request: CanvasFocusRequest): string {
  switch (request.kind) {
    case 'node':
      return `${workspaceId}:node:${request.nodeId}:${request.sequence}`
    case 'space':
      return `${workspaceId}:space:${request.spaceId}:${request.sequence}`
    case 'allSpaces':
      return `${workspaceId}:allSpaces:${request.sequence}`
  }
}

export function useWorkspaceCanvasViewportNavigation({
  canvasRef,
  workspaceId,
  reactFlow,
  focusRequest,
  focusTargetExists,
  expandNode,
  focusSpaceInViewport,
  focusAllInViewport,
  focusNodeTargetZoom,
}: {
  canvasRef: React.RefObject<HTMLDivElement | null>
  workspaceId: string
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>, Edge>
  focusRequest?: CanvasFocusRequest | null
  /**
   * Whether the document has the window the focus request names. A request whose window has not
   * arrived yet is retried when this turns true; the document itself is read when the request runs.
   */
  focusTargetExists: boolean
  expandNode: (id: string) => Node<TerminalNodeData> | undefined
  focusSpaceInViewport: (spaceId: string) => boolean
  focusAllInViewport: () => void
  focusNodeTargetZoom: number
}): void {
  // Stop the underlying D3 transition before this canvas's lifecycle is released.
  // Interrupted React Flow promises do not settle, so cleanup must be synchronous.
  useLayoutEffect(() => {
    const scope = canvasRef.current
    return () => {
      if (scope) {
        clearWindowFocus(scope)
      }
      void reactFlow.setViewport(reactFlow.getViewport(), { duration: 0 })
    }
  }, [canvasRef, reactFlow, workspaceId])

  // The key of the request this canvas served last; null once the request is cleared.
  const servedRequestKeyRef = useRef<string | null>(null)
  const cancelInputFocusRef = useRef<(() => void) | null>(null)

  // Cancel the previous workspace before layout navigation installs its next input request.
  useLayoutEffect(() => () => cancelInputFocusRef.current?.(), [workspaceId])

  // The workspace this canvas shows. The reader changes identity exactly with the workspace, so it
  // keys the entry below, and the entry reads the committed camera through it when it runs.
  const readDocument = useReadCanvasDocument()

  // Places the camera for the focus request and the workspace as they are when it runs. `entering`
  // is true once per entry: the request's target replaces the restore, and without a target the
  // committed viewport is applied. A later run only serves a request that has not been served yet
  // (a new sequence, or a target that appeared later) and never restores. A request to fit all
  // Spaces that arrives with the entry is served by the restore (the project canvas of another
  // workspace shows that workspace's own camera); a later one is the command.
  const applyViewportIntent = useEffectEvent((entering: boolean): void => {
    const request = focusRequest ?? null
    const requestKey = request ? focusRequestKey(workspaceId, request) : null
    if (!requestKey) {
      servedRequestKeyRef.current = null
    }
    const hasPendingRequest =
      requestKey !== null && (entering || servedRequestKeyRef.current !== requestKey)

    if (!entering && !hasPendingRequest) {
      if (request?.kind !== 'node' || request.focusInput !== true) {
        cancelInputFocusRef.current?.()
      }
      return
    }

    cancelInputFocusRef.current?.()

    if (hasPendingRequest && request?.kind === 'node') {
      const target = expandNode(request.nodeId)
      if (target) {
        servedRequestKeyRef.current = requestKey
        focusNodeInViewport(reactFlow, target, {
          duration: 220,
          zoom: focusNodeTargetZoom,
        })
        if (canvasRef.current) {
          showWindowFocus(canvasRef.current, target.id)
        }
        if (request.focusInput === true) {
          cancelInputFocusRef.current = requestViewportNodeInputFocus(target.id)
        }
        return
      }
    }

    if (hasPendingRequest && request?.kind === 'space' && focusSpaceInViewport(request.spaceId)) {
      servedRequestKeyRef.current = requestKey
      return
    }

    if (hasPendingRequest && request?.kind === 'allSpaces') {
      servedRequestKeyRef.current = requestKey
      if (!entering) {
        focusAllInViewport()
        return
      }
    }

    if (entering) {
      void reactFlow.setViewport(readDocument().viewport, { duration: 0 })
    }
  })

  // The entry: once React Flow is initialized for this workspace, and once more for each later
  // workspace. Readiness is explicit: restore before passive creation focus, without a delayed
  // frame that could overwrite a newer navigation or user gesture. The event function is left out
  // of the list on purpose; it reads the latest render, and listing it would rerun the entry on
  // every render.
  useLayoutEffect(() => {
    if (reactFlow.viewportInitialized) {
      applyViewportIntent(true)
    }
  }, [readDocument, reactFlow.viewportInitialized])

  // A request that arrives after the entry, or whose target appears later. It runs after the entry
  // in the entry's own commit, finds the request served there, and does nothing.
  useLayoutEffect(() => {
    if (reactFlow.viewportInitialized) {
      applyViewportIntent(false)
    }
  }, [
    canvasRef,
    focusAllInViewport,
    focusNodeTargetZoom,
    focusRequest,
    focusSpaceInViewport,
    focusTargetExists,
    reactFlow,
    expandNode,
    workspaceId,
  ])
}
