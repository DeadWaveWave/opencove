import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TerminalFileLinkOpenRequest } from '@shared/types/terminalLinkNavigation'
import {
  resolveDocumentNavigationDestination,
  resolveDocumentNavigationRequest,
  type DocumentNavigationIntent,
} from '../../../../../domain/documentNavigation'
import type { WorkspaceDocumentNavigation } from '../WorkspaceDocumentNavigationContext'
import { useCanvasDocument, useReadCanvasDocument } from '../../../store/canvasStoreContext'
import type { WorkspaceDocument } from '../../../store/workspaceDocument'
import { resolveFilesystemNodeMountId } from '../filesystemNodeBinding'
import {
  useWorkspaceDocumentOpening,
  type WorkspaceDocumentOpeningArgs,
} from './useWorkspaceDocumentOpening'

const selectNodes = (document: WorkspaceDocument) => document.nodes
const selectSpaces = (document: WorkspaceDocument) => document.spaces

export function useWorkspaceDocumentNavigation(
  options: WorkspaceDocumentOpeningArgs & {
    workspaceId: string
    openSpaceExplorer: (spaceId: string) => void
    openExplorerSpaceId: string | null
  },
): WorkspaceDocumentNavigation {
  const { openSpaceExplorer, openExplorerSpaceId, workspaceId } = options
  const readDocument = useReadCanvasDocument()
  const openDocument = useWorkspaceDocumentOpening(options)
  const [navigationByNode, setNavigationByNode] = useState<
    ReadonlyMap<string, DocumentNavigationIntent>
  >(() => new Map())
  const [directoryTarget, setDirectoryTarget] =
    useState<WorkspaceDocumentNavigation['directoryTarget']>(null)
  const nextRequestRef = useRef(0)
  const requestsBySource = useRef(new Map<string, number>())
  const aliveRef = useRef(true)
  const activeWorkspaceRef = useRef(workspaceId)
  activeWorkspaceRef.current = workspaceId
  // Subscribed, not read: the canvas renders for configuration only, so the two effects that prune
  // what the canvas no longer holds run for the document writes this subscription renders. The
  // providers that call this hook render for it; their children are Inner's stable elements.
  const nodes = useCanvasDocument(selectNodes)
  const spaces = useCanvasDocument(selectSpaces)
  useEffect(() => {
    aliveRef.current = true
    setNavigationByNode(new Map())
    setDirectoryTarget(null)
    requestsBySource.current.clear()
    return () => {
      aliveRef.current = false
    }
  }, [workspaceId])
  useEffect(() => {
    const sourceIds = new Set(nodes.map(node => node.id))
    for (const nodeId of requestsBySource.current.keys()) {
      if (!sourceIds.has(nodeId)) {
        requestsBySource.current.delete(nodeId)
      }
    }
    setNavigationByNode(previous => {
      const next = new Map(previous)
      for (const [nodeId, intent] of next) {
        const node = nodes.find(candidate => candidate.id === nodeId)
        if (
          node?.data.document?.uri !== intent.uri ||
          !node ||
          resolveFilesystemNodeMountId(node.id, node.data, spaces) !== intent.mountId
        ) {
          next.delete(nodeId)
        }
      }
      return next.size === previous.size ? previous : next
    })
  }, [nodes, spaces])
  useEffect(() => {
    if (!directoryTarget) {
      return
    }
    const space = spaces.find(candidate => candidate.id === directoryTarget.spaceId)
    if (
      openExplorerSpaceId !== directoryTarget.spaceId ||
      !space ||
      (space.targetMountId ?? null) !== directoryTarget.mountId
    ) {
      setDirectoryTarget(null)
    }
  }, [directoryTarget, openExplorerSpaceId, spaces])

  const acknowledgeNavigation = useCallback((nodeId: string, requestId: number) => {
    setNavigationByNode(previous => {
      if (previous.get(nodeId)?.requestId !== requestId) {
        return previous
      }
      const next = new Map(previous)
      next.delete(nodeId)
      return next
    })
  }, [])

  const openFileLink = useCallback(
    async (sourceNodeId: string, resolved: TerminalFileLinkOpenRequest): Promise<boolean> => {
      const request = resolveDocumentNavigationRequest(
        readDocument().spaces,
        sourceNodeId,
        resolved,
      )
      const source = readDocument().nodes.find(node => node.id === sourceNodeId)
      const sourceMountId = source?.data.workerBinding?.mountId ?? null
      const sourceEndpointId = source?.data.workerBinding?.endpointId ?? 'local'
      const localFallback = request.mountId === null && sourceEndpointId === 'local'
      if (
        !aliveRef.current ||
        activeWorkspaceRef.current !== workspaceId ||
        !source ||
        (sourceMountId !== request.mountId && !localFallback) ||
        (source.data.workerBinding?.endpointId !== undefined &&
          source.data.workerBinding.endpointId !== 'local' &&
          !request.mountId)
      ) {
        return false
      }
      const destination = resolveDocumentNavigationDestination(
        readDocument().spaces,
        sourceNodeId,
        request.mountId,
      )
      if (!destination) {
        return false
      }
      const requestId = ++nextRequestRef.current
      const sourceSessionId = source.data.sessionId
      requestsBySource.current.set(sourceNodeId, requestId)
      const isRequestCurrent = () => {
        const document = readDocument()
        const current = document.nodes.find(node => node.id === sourceNodeId)
        const currentDestination = resolveDocumentNavigationDestination(
          document.spaces,
          sourceNodeId,
          request.mountId,
        )
        return (
          aliveRef.current &&
          activeWorkspaceRef.current === workspaceId &&
          requestsBySource.current.get(sourceNodeId) === requestId &&
          current?.data.sessionId === sourceSessionId &&
          (current?.data.workerBinding?.endpointId ?? 'local') === sourceEndpointId &&
          (current?.data.workerBinding?.mountId ?? null) === sourceMountId &&
          currentDestination?.spaceId === destination.spaceId
        )
      }
      if (request.kind === 'directory') {
        if (!destination.spaceId) {
          return false
        }
        setDirectoryTarget({
          spaceId: destination.spaceId,
          mountId: request.mountId,
          uri: request.uri,
        })
        openSpaceExplorer(destination.spaceId)
        return true
      }
      const space = readDocument().spaces.find(candidate => candidate.id === destination.spaceId)
      const opened = await openDocument({
        ...destination,
        uri: request.uri,
        mountId: request.mountId,
        anchor: space?.rect
          ? { x: space.rect.x + 24, y: space.rect.y + 46 }
          : { x: source.position.x + source.data.width + 24, y: source.position.y },
        placement: { preferredDirection: 'right' },
        isRequestCurrent,
      })
      if (!opened || !isRequestCurrent()) {
        return false
      }
      const document = readDocument()
      const currentDocument = document.nodes.find(node => node.id === opened.id)
      if (
        currentDocument?.data.document?.uri !== request.uri ||
        !currentDocument ||
        resolveFilesystemNodeMountId(currentDocument.id, currentDocument.data, document.spaces) !==
          request.mountId
      ) {
        return false
      }
      const intent: DocumentNavigationIntent = {
        requestId,
        uri: request.uri,
        mountId: request.mountId,
        line: request.line,
        column: request.column,
        lineEnd: request.lineEnd,
        columnEnd: request.columnEnd,
      }
      setNavigationByNode(previous =>
        (previous.get(opened.id)?.requestId ?? 0) > requestId
          ? previous
          : new Map(previous).set(opened.id, intent),
      )
      return true
    },
    [openDocument, openSpaceExplorer, readDocument, workspaceId],
  )

  return useMemo(
    () => ({ openFileLink, navigationByNode, acknowledgeNavigation, directoryTarget }),
    [openFileLink, navigationByNode, acknowledgeNavigation, directoryTarget],
  )
}
