import { confirmManagedClaudeRuntime } from '../../../utils/managedClaudeProjection'
import { useCallback } from 'react'
import type { Node } from '@xyflow/react'
import { useTranslation } from '@app/renderer/i18n'
import type {
  ImageNodeData,
  Point,
  TaskPriority,
  TerminalNodeData,
  WorkspaceSpaceRect,
  WorkspaceSpaceState,
} from '../../../types'
import { useCanvasShown, useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { resolveInitialAgentRuntimeStatus } from '../../../utils/agentRuntimeStatus'
import { cleanupFailedNodePlacement } from '../../../utils/managedClaudeLifecycle'
import { findNearestFreePositionOnRight, inflateRect, type Rect } from '../../../utils/collision'
import { SPACE_NODE_PADDING } from '../../../utils/spaceLayout'
import { guardNodeFromSyncOverwrite } from '../../../utils/syncNodeGuards'
import { resolveImageNodeSizeFromNaturalDimensions } from '../../../utils/workspaceNodeSizing'
import {
  resolveDefaultAgentWindowSize,
  resolveDefaultImageWindowSize,
  resolveDefaultNoteWindowSize,
  resolveDefaultTaskWindowSize,
  resolveDefaultTerminalWindowSize,
} from '../constants'
import type { CreateNodeInput, NodeCreationPlacementOptions, NodePlacementOptions } from '../types'
import type {
  CreateNoteNodeOptions,
  UseWorkspaceCanvasNodeCreationParams,
} from './useNodesStore.types'
import { useCreatedNodePublisher } from './useCreatedNodePublisher'
import { useWorkspaceCanvasFilesystemNodeCreation } from './useNodesStore.createFilesystemNodes'
import { EMPTY_NODE_KIND_DATA } from './useNodesStore.nodeData'
import { useWorkspaceCanvasWebsiteNodeCreation } from './useNodesStore.createWebsiteNode'
import { useWorkspaceCanvasRoleNodeCreation } from './useNodesStore.createRoleNode'
import { useWorkspaceCanvasPluginNodeCreation } from './useNodesStore.createPluginNode'
import {
  resolveCreationInteractionLayout,
  resolveNodesPlacement,
} from './useNodesStore.resolvePlacement'

function resolveSpaceRects(spaces: WorkspaceSpaceState[]): WorkspaceSpaceRect[] {
  return spaces.map(space => space.rect).filter((rect): rect is WorkspaceSpaceRect => rect !== null)
}
export function useWorkspaceCanvasNodeCreation({
  workspaceId,
  onShowMessage,
  onNodeCreated,
  standardWindowSizeBucket,
  browserDefaultMode,
  readAgentSettings,
}: UseWorkspaceCanvasNodeCreationParams) {
  const { t } = useTranslation()
  // Every creator writes through the publisher, which takes the writer from context.
  const publishNodes = useCreatedNodePublisher()
  // Placement reads the committed document when a creator runs, for the workspace of this render.
  const readDocument = useReadCanvasDocument()
  const shown = useCanvasShown()
  const notifyNodeCreated = useCallback(
    (nodeId: string, focusViewportOnCreate: boolean | undefined) => {
      if (focusViewportOnCreate === false) {
        return
      }

      onNodeCreated?.(nodeId)
    },
    [onNodeCreated],
  )
  const createNodeForSession = useCallback(
    async ({
      nodeId,
      sessionId,
      managedClaudeLifecycle,
      profileId,
      runtimeKind,
      terminalGeometry,
      workerBinding,
      title,
      anchor,
      kind,
      agent,
      executionDirectory,
      expectedDirectory,
      placement,
      standardWindowSizeBucket: bucketOfCaller,
    }: CreateNodeInput): Promise<Node<TerminalNodeData> | null> => {
      const bucket = bucketOfCaller ?? readAgentSettings().standardWindowSizeBucket
      const defaultSize =
        kind === 'agent'
          ? resolveDefaultAgentWindowSize(bucket, agent?.provider)
          : resolveDefaultTerminalWindowSize(bucket)
      const resolvedPlacement = resolveNodesPlacement({
        workspaceId,
        getSpaces: () => readDocument().spaces,
        anchor,
        size: defaultSize,
        getNodes: () => readDocument().nodes,
        targetSpaceRect: placement?.targetSpaceRect ?? null,
        preferredDirection: placement?.preferredDirection,
        avoidRects: placement?.avoidRects,
      })
      if (resolvedPlacement.canPlace !== true) {
        await cleanupFailedNodePlacement({ sessionId, managedClaudeLifecycle })
        onShowMessage?.(t('messages.noTerminalSlotNearby'), 'warning')
        return null
      }
      const now = new Date().toISOString()
      const normalizedExecutionDirectory =
        kind === 'agent'
          ? (agent?.executionDirectory ?? null)
          : (executionDirectory?.trim() ?? null)
      const normalizedExpectedDirectory =
        kind === 'agent'
          ? (agent?.expectedDirectory ?? agent?.executionDirectory ?? null)
          : (expectedDirectory?.trim() ?? executionDirectory?.trim() ?? null)
      const nextNode: Node<TerminalNodeData> = {
        id: nodeId ?? crypto.randomUUID(),
        type: 'terminalNode',
        position: resolvedPlacement.placement,
        data: {
          sessionId,
          profileId: profileId ?? null,
          runtimeKind,
          terminalGeometry: terminalGeometry ?? null,
          workerBinding: workerBinding ?? null,
          title,
          titlePinnedByUser: false,
          width: defaultSize.width,
          height: defaultSize.height,
          kind,
          status:
            kind === 'agent'
              ? agent?.launchMode === 'resume'
                ? ('standby' as const)
                : resolveInitialAgentRuntimeStatus(agent?.prompt)
              : null,
          startedAt: now,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          executionDirectory:
            normalizedExecutionDirectory && normalizedExecutionDirectory.length > 0
              ? normalizedExecutionDirectory
              : null,
          expectedDirectory:
            normalizedExpectedDirectory && normalizedExpectedDirectory.length > 0
              ? normalizedExpectedDirectory
              : null,
          autoFocus: true,
          ...EMPTY_NODE_KIND_DATA,
          agent: kind === 'agent' ? (agent ?? null) : null,
        },
        draggable: true,
        selectable: false,
      }
      if (managedClaudeLifecycle) {
        nextNode.data.managedClaudeBindingObservation = managedClaudeLifecycle.binding
        const projected = await confirmManagedClaudeRuntime(nextNode.id, nextNode.data)
        if (!projected) {
          return null
        }
        nextNode.data = projected
      }
      guardNodeFromSyncOverwrite(nextNode.id, 2_500)
      publishNodes(prevNodes => [...prevNodes, nextNode], { flush: true })
      onNodeCreated?.(nextNode.id)
      return nextNode
    },
    [onNodeCreated, onShowMessage, readAgentSettings, readDocument, publishNodes, workspaceId, t],
  )
  const createNoteNode = useCallback(
    (anchor: Point, options: CreateNoteNodeOptions = {}): Node<TerminalNodeData> | null => {
      const noteSize = resolveDefaultNoteWindowSize(standardWindowSizeBucket)
      const current = readDocument()
      const layout = resolveCreationInteractionLayout(workspaceId, current.nodes, current.spaces)
      const spaceObstacles: Rect[] = resolveSpaceRects(layout.spaces).map(rect =>
        inflateRect(
          {
            left: rect.x,
            top: rect.y,
            right: rect.x + rect.width,
            bottom: rect.y + rect.height,
          },
          SPACE_NODE_PADDING,
        ),
      )

      const resolvedPlacement =
        options.placementStrategy === 'right-no-push'
          ? (() => {
              const placement = findNearestFreePositionOnRight(
                anchor,
                noteSize,
                layout.nodes,
                undefined,
                spaceObstacles,
              )
              return {
                placement: placement ?? anchor,
                canPlace: placement !== null,
              }
            })()
          : resolveNodesPlacement({
              workspaceId,
              getSpaces: () => current.spaces,
              anchor,
              size: noteSize,
              getNodes: () => current.nodes,
              targetSpaceRect: options.placement?.targetSpaceRect ?? null,
              preferredDirection: options.placement?.preferredDirection,
              avoidRects: options.placement?.avoidRects,
            })

      if (resolvedPlacement.canPlace !== true) {
        onShowMessage?.(
          options.placementStrategy === 'right-no-push'
            ? t('messages.noWindowSlotOnRight')
            : t('messages.noWindowSlotNearby'),
          'warning',
        )
        return null
      }

      const now = new Date().toISOString()

      const nextNode: Node<TerminalNodeData> = {
        id: crypto.randomUUID(),
        type: 'noteNode',
        position: resolvedPlacement.placement,
        data: {
          sessionId: '',
          title: t('noteNode.title'),
          titlePinnedByUser: false,
          width: noteSize.width,
          height: noteSize.height,
          kind: 'note',
          status: null,
          startedAt: now,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          ...EMPTY_NODE_KIND_DATA,
          note: {
            text: options.initialText ?? '',
          },
        },
        draggable: true,
        selectable: true,
      }

      guardNodeFromSyncOverwrite(nextNode.id, 2_500)
      publishNodes(prevNodes => [...prevNodes, nextNode], { flush: true })
      onNodeCreated?.(nextNode.id)
      return nextNode
    },
    [
      onNodeCreated,
      onShowMessage,
      readDocument,
      publishNodes,
      standardWindowSizeBucket,
      workspaceId,
      t,
    ],
  )

  const createTaskNode = useCallback(
    (
      anchor: Point,
      title: string,
      requirement: string,
      autoGeneratedTitle: boolean,
      priority: TaskPriority,
      tags: string[],
      placementOptions?: NodePlacementOptions,
    ): Node<TerminalNodeData> | null => {
      const defaultTaskSize = resolveDefaultTaskWindowSize(standardWindowSizeBucket)

      const resolvedPlacement = resolveNodesPlacement({
        workspaceId,
        getSpaces: () => readDocument().spaces,
        anchor,
        size: defaultTaskSize,
        getNodes: () => readDocument().nodes,
        targetSpaceRect: placementOptions?.targetSpaceRect ?? null,
        preferredDirection: placementOptions?.preferredDirection,
        avoidRects: placementOptions?.avoidRects,
      })

      if (resolvedPlacement.canPlace !== true) {
        onShowMessage?.(t('messages.noWindowSlotNearby'), 'warning')
        return null
      }

      const now = new Date().toISOString()

      const nextNode: Node<TerminalNodeData> = {
        id: crypto.randomUUID(),
        type: 'taskNode',
        position: resolvedPlacement.placement,
        data: {
          sessionId: '',
          title,
          titlePinnedByUser: false,
          width: defaultTaskSize.width,
          height: defaultTaskSize.height,
          kind: 'task',
          status: null,
          startedAt: null,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          ...EMPTY_NODE_KIND_DATA,
          task: {
            requirement,
            status: 'todo',
            priority,
            tags,
            linkedAgentNodeId: null,
            agentSessions: [],
            lastRunAt: null,
            autoGeneratedTitle,
            createdAt: now,
            updatedAt: now,
          },
        },
        draggable: true,
        selectable: true,
      }

      guardNodeFromSyncOverwrite(nextNode.id, 2_500)
      publishNodes(prevNodes => [...prevNodes, nextNode], { flush: true })
      onNodeCreated?.(nextNode.id)
      return nextNode
    },
    [
      onNodeCreated,
      onShowMessage,
      readDocument,
      publishNodes,
      standardWindowSizeBucket,
      workspaceId,
      t,
    ],
  )

  const { createRoleNode } = useWorkspaceCanvasRoleNodeCreation({
    workspaceId,
    onShowMessage,
    onNodeCreated,
    standardWindowSizeBucket,
  })

  const createImageNode = useCallback(
    (anchor: Point, image: ImageNodeData, placementOptions?: NodeCreationPlacementOptions) => {
      const defaultSize =
        placementOptions?.sizeOverride ?? resolveDefaultImageWindowSize(standardWindowSizeBucket)
      const desiredSize = resolveImageNodeSizeFromNaturalDimensions({
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight,
        preferred: defaultSize,
      })
      const resolvedPlacement = resolveNodesPlacement({
        workspaceId,
        getSpaces: () => readDocument().spaces,
        anchor,
        size: desiredSize,
        getNodes: () => readDocument().nodes,
        targetSpaceRect: placementOptions?.targetSpaceRect ?? null,
        preferredDirection: placementOptions?.preferredDirection,
        avoidRects: placementOptions?.avoidRects,
      })

      if (resolvedPlacement.canPlace !== true) {
        onShowMessage?.(t('messages.noWindowSlotNearby'), 'warning')
        return null
      }

      const nextNode: Node<TerminalNodeData> = {
        id: crypto.randomUUID(),
        type: 'imageNode',
        position: resolvedPlacement.placement,
        data: {
          sessionId: '',
          title: image.fileName?.trim().length ? image.fileName.trim() : t('imageNode.title'),
          titlePinnedByUser: false,
          width: desiredSize.width,
          height: desiredSize.height,
          kind: 'image',
          status: null,
          startedAt: null,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          ...EMPTY_NODE_KIND_DATA,
          image,
        },
        draggable: true,
        selectable: true,
      }

      guardNodeFromSyncOverwrite(nextNode.id, 2_500)
      publishNodes(prevNodes => [...prevNodes, nextNode], { flush: true })
      notifyNodeCreated(nextNode.id, placementOptions?.focusViewportOnCreate)
      return nextNode
    },
    [
      notifyNodeCreated,
      onShowMessage,
      readDocument,
      publishNodes,
      standardWindowSizeBucket,
      workspaceId,
      t,
    ],
  )

  const { createDocumentNode, createFolderNode } = useWorkspaceCanvasFilesystemNodeCreation({
    workspaceId,
    onShowMessage,
    onNodeCreated,
    standardWindowSizeBucket,
  })

  const createWebsiteNode = useWorkspaceCanvasWebsiteNodeCreation({
    workspaceId,
    onShowMessage,
    onNodeCreated,
    standardWindowSizeBucket,
    browserDefaultMode,
  })

  const createPluginNode = useWorkspaceCanvasPluginNodeCreation({
    onShowMessage,
    workspaceId,
    readDocument,
    shown,
    onNodeCreated,
  })

  return {
    createNodeForSession,
    createNoteNode,
    createTaskNode,
    createRoleNode,
    createImageNode,
    createDocumentNode,
    createFolderNode,
    createWebsiteNode,
    createPluginNode,
  }
}
