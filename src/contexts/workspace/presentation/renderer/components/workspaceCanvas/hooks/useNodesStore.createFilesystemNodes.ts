import { useCallback } from 'react'
import type { Node } from '@xyflow/react'
import { useTranslation } from '@app/renderer/i18n'
import type { NodeWorkerBinding } from '@shared/types/nodeWorkerBinding'
import type { DocumentNodeData, FolderNodeData, Point, TerminalNodeData } from '../../../types'
import { useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { useCanvasCollapseStore } from '../../../store/useCanvasCollapseStore'
import {
  EMPTY_CANVAS_COLLAPSE,
  getCollapsedNodeSize,
  setCollapsed,
} from '../../../utils/canvasCollapse'
import { projectCanvasInteractionLayout } from '../../../utils/canvasInteractionLayout'
import { resolveCanonicalNodeSize } from '../../../utils/workspaceNodeSizing'
import { guardNodeFromSyncOverwrite } from '../../../utils/syncNodeGuards'
import type { NodeCreationPlacementOptions } from '../types'
import { useCreatedNodePublisher } from './useCreatedNodePublisher'
import { buildFilesystemCanvasNode, filesystemNodeParts } from './useNodesStore.filesystemNode'
import { resolveNodesPlacement } from './useNodesStore.resolvePlacement'
import type { UseWorkspaceCanvasNodeCreationParams } from './useNodesStore.types'

export function useWorkspaceCanvasFilesystemNodeCreation({
  workspaceId: canvasWorkspaceId,
  onShowMessage,
  onNodeCreated,
  standardWindowSizeBucket,
}: Omit<UseWorkspaceCanvasNodeCreationParams, 'browserDefaultMode' | 'readAgentSettings'>) {
  const { t } = useTranslation()
  const readDocument = useReadCanvasDocument()
  const publishNodes = useCreatedNodePublisher()
  const create = useCallback(
    (
      anchor: Point,
      payload:
        | { kind: 'document'; document: DocumentNodeData; workspaceId?: string }
        | { kind: 'folder'; folder: FolderNodeData; workspaceId: string },
      placement: NodeCreationPlacementOptions | undefined,
      workerBinding: NodeWorkerBinding | undefined,
    ): Node<TerminalNodeData> | null => {
      if (!filesystemNodeParts(payload)) {
        return null
      }
      const size =
        placement?.sizeOverride ??
        resolveCanonicalNodeSize({
          kind: payload.kind,
          bucket: standardWindowSizeBucket,
        })
      const snapshot = readDocument()
      const layout = payload.workspaceId
        ? projectCanvasInteractionLayout(
            snapshot.nodes,
            snapshot.spaces,
            useCanvasCollapseStore.getState().workspaces[payload.workspaceId] ??
              EMPTY_CANVAS_COLLAPSE,
          )
        : { nodes: snapshot.nodes, spaces: snapshot.spaces }
      const resolved = resolveNodesPlacement({
        workspaceId: payload.workspaceId ?? canvasWorkspaceId,
        getSpaces: () => snapshot.spaces,
        anchor,
        size: payload.workspaceId ? getCollapsedNodeSize() : size,
        getNodes: () => layout.nodes,
        getSpaceRects: () => layout.spaces.flatMap(space => (space.rect ? [space.rect] : [])),
        targetSpaceRect: placement?.targetSpaceRect ?? null,
        preferredDirection: placement?.preferredDirection,
        avoidRects: placement?.avoidRects,
      })
      if (!resolved.canPlace) {
        onShowMessage?.(t('messages.noWindowSlotNearby'), 'warning')
        return null
      }
      const node = buildFilesystemCanvasNode({
        id: crypto.randomUUID(),
        payload,
        position: resolved.placement,
        size,
        workerBinding,
        fallbackTitle: t('documentNode.title'),
      })
      if (!node) {
        return null
      }
      if (payload.workspaceId) {
        useCanvasCollapseStore.getState().update(payload.workspaceId, current => ({
          ...current,
          collapsedNodeIds: setCollapsed(current.collapsedNodeIds, node.id, true),
        }))
      }
      guardNodeFromSyncOverwrite(node.id, 2_500)
      publishNodes(previous => [...previous, node], { flush: true })
      if (placement?.focusViewportOnCreate !== false) {
        onNodeCreated?.(node.id)
      }
      return node
    },
    [
      canvasWorkspaceId,
      readDocument,
      publishNodes,
      onShowMessage,
      onNodeCreated,
      standardWindowSizeBucket,
      t,
    ],
  )

  const createDocumentNode = useCallback(
    (
      anchor: Point,
      document: DocumentNodeData,
      placement?: NodeCreationPlacementOptions,
      workerBinding?: NodeWorkerBinding,
      presentation?: { workspaceId: string; collapsed: true },
    ) =>
      create(
        anchor,
        { kind: 'document', document, workspaceId: presentation?.workspaceId },
        placement,
        workerBinding,
      ),
    [create],
  )
  const createFolderNode = useCallback(
    (
      anchor: Point,
      folder: FolderNodeData,
      workerBinding: NodeWorkerBinding,
      workspaceId: string,
      placement?: NodeCreationPlacementOptions,
    ) => create(anchor, { kind: 'folder', folder, workspaceId }, placement, workerBinding),
    [create],
  )
  return { createDocumentNode, createFolderNode }
}
