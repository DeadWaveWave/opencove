import { useCallback, useEffect, useRef } from 'react'
import type { Node } from '@xyflow/react'
import type { Point, TerminalNodeData } from '../../../types'
import type { NodeCreationPlacementOptions } from '../types'
import type { WorkspaceCanvasSpaceExplorerArgs } from './useSpaceExplorer.types'
import { useCanvasCamera } from '../canvasCamera'
import { useCanvasDocumentCommands, useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { useCanvasNodeWriter } from './useCanvasNodeWriter'
import { assignNodeToSpaceAndExpand } from './useInteractions.spaceAssignment'
import { repositionCreatedExplorerNode } from './useSpaceExplorer.materializePlacement'
import {
  resolveFilesystemEntryBinding,
  resolveFilesystemNodeMountId,
} from '../filesystemNodeBinding'

export type WorkspaceDocumentOpeningArgs = Pick<
  WorkspaceCanvasSpaceExplorerArgs,
  'workspaceId' | 'reactFlow' | 'createDocumentNode'
> & { expandNode?: (id: string) => Node<TerminalNodeData> | undefined }

export interface WorkspaceDocumentOpenRequest {
  uri: string
  mountId: string | null
  spaceId: string | null
  anchor: Point
  placement?: NodeCreationPlacementOptions
  isRequestCurrent?: () => boolean
}

/** Shared materialization route for Explorer and terminal navigation. */
export function useWorkspaceDocumentOpening({
  workspaceId,
  reactFlow,
  createDocumentNode,
  expandNode,
}: WorkspaceDocumentOpeningArgs) {
  const readDocument = useReadCanvasDocument()
  const { requestPersistFlush } = useCanvasDocumentCommands()
  const { updateNodes, updateCanvasDocument } = useCanvasNodeWriter()
  const activeWorkspaceRef = useRef(workspaceId)
  activeWorkspaceRef.current = workspaceId
  const camera = useCanvasCamera(reactFlow)
  const aliveRef = useRef(true)
  const lifecycleRef = useRef(0)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      lifecycleRef.current += 1
    }
  }, [workspaceId])
  return useCallback(
    async (request: WorkspaceDocumentOpenRequest): Promise<Node<TerminalNodeData> | null> => {
      const lifecycle = lifecycleRef.current
      const resolveSpace = () =>
        readDocument().spaces.find(candidate => candidate.id === request.spaceId) ?? null
      const isCurrent = () => {
        const space = resolveSpace()
        return (
          aliveRef.current &&
          lifecycleRef.current === lifecycle &&
          activeWorkspaceRef.current === workspaceId &&
          request.isRequestCurrent?.() !== false &&
          (request.spaceId === null ||
            (!!space?.rect &&
              (request.mountId === null || (space.targetMountId ?? null) === request.mountId)))
        )
      }
      if (!isCurrent()) {
        return null
      }
      const findExisting = () => {
        const { nodes, spaces } = readDocument()
        return nodes.find(node => {
          if (node.data.kind !== 'document' || node.data.document?.uri !== request.uri) {
            return false
          }
          const ownerSpace = spaces.find(candidate => candidate.nodeIds.includes(node.id))
          return (
            (ownerSpace?.id ?? null) === request.spaceId &&
            resolveFilesystemNodeMountId(node.id, node.data, spaces) === request.mountId
          )
        })
      }
      const reveal = (node: Node<TerminalNodeData>) => {
        const expanded = expandNode ? expandNode(node.id) : node
        if (!expanded) {
          return null
        }
        // The window is revealed only while this canvas is the one on screen; opening it is not.
        camera.focusNode(expanded, { duration: 120, zoom: reactFlow.getZoom() })
        return expanded
      }
      const existing = findExisting()
      if (existing) {
        return reveal(existing)
      }
      const binding = await resolveFilesystemEntryBinding(request.mountId, request.uri).catch(
        () => null,
      )
      if (!binding || !isCurrent()) {
        return null
      }
      // Another opening may have completed while the mount binding was resolving.
      const concurrent = findExisting()
      if (concurrent) {
        return reveal(concurrent)
      }
      const space = resolveSpace()
      const placement = { ...request.placement, targetSpaceRect: space?.rect ?? null }
      const created = createDocumentNode(request.anchor, { uri: request.uri }, placement, binding)
      if (!created) {
        return null
      }
      // The reposition writes the moved node to the document; the push-away below takes the
      // node from there (#725, #758), and `placed` is what this action returns.
      const placed = repositionCreatedExplorerNode({
        created,
        creationAnchor: request.anchor,
        creationPlacement: placement,
        readDocument,
        updateNodes,
      })
      if (space) {
        assignNodeToSpaceAndExpand({
          workspaceId,
          createdNodeId: created.id,
          targetSpaceId: space.id,
          updateCanvasDocument,
        })
      }
      requestPersistFlush()
      return placed
    },
    [
      camera,
      createDocumentNode,
      workspaceId,
      expandNode,
      reactFlow,
      readDocument,
      requestPersistFlush,
      updateNodes,
      updateCanvasDocument,
    ],
  )
}
