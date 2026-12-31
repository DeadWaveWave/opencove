import { killUnownedNodeRuntime } from '../../../utils/managedClaudeLifecycle'
import { useCallback, useRef } from 'react'
import type { Node } from '@xyflow/react'
import type { NodeLabelColorOverride } from '@shared/types/labelColor'
import type { NodeFrame, Point, Size, TerminalNodeData } from '../../../types'
import { useScrollbackStore } from '../../../store/useScrollbackStore'
import { useWebsiteWindowStore } from '../../../store/useWebsiteWindowStore'
import { findNearestFreePosition } from '../../../utils/collision'
import { cleanupNodeRuntimeArtifacts } from '../../../utils/nodeRuntimeCleanup'
import { resolvedRuntimeSessionId } from '../../../utils/resolvedRuntimeSessionId'
import {
  resolveAgentNodeMinSize,
  resolveCanonicalNodeMinSize,
} from '../../../utils/workspaceNodeSizing'
import {
  useCanvasDocumentCommands,
  useCanvasUiCommands,
  useReadCanvasDocument,
  useReadCanvasInteraction,
} from '../../../store/canvasStoreContext'
import { isActiveWorkspace } from '../../../store/workspaceDocumentCommands'
import { useCanvasNodeWriter } from './useCanvasNodeWriter'
import { removeNodeWithRelations } from './useNodesStore.closeNode'
import { resolveWorkspaceLayoutAfterNodeResize } from './useNodesStore.resolveResizeLayout'
import { useWorkspaceCanvasNodeCreation } from './useNodesStore.createNodes'
import { publishWorkspaceNodesClosed } from '../nodeClosureEvents'
import { useWorkspaceCanvasNoteNodeMutations } from './useNodesStore.noteMutations'
import { useWorkspaceCanvasRoleNodeMutations } from './useNodesStore.roleMutations'
import { useWorkspaceCanvasWebsiteNodeMutations } from './useNodesStore.websiteMutations'
import { resolveRenamedWorkspaceNodeTitle, shouldRenameWorkspaceNode } from './useNodesStore.title'
import { notifyTerminalTitleChanged } from '../../../utils/terminalTitleSignal'
import type {
  UseWorkspaceCanvasNodesStoreParams,
  UseWorkspaceCanvasNodesStoreResult,
} from './useNodesStore.types'
import { persistNodeScrollback } from './useNodesStore.scrollbackPersistence'
import { useTerminalAgentOverlayMutations } from './useNodesStore.terminalAgentOverlay'
import { getPluginManifest } from '@contexts/plugins/presentation/renderer/usePluginRegistry'

export function useWorkspaceCanvasNodesStore({
  workspaceId,
  workspacePath,
  onShowMessage,
  standardWindowSizeBucket,
  browserDefaultMode,
  readAgentSettings,
}: UseWorkspaceCanvasNodesStoreParams): UseWorkspaceCanvasNodesStoreResult {
  // What this store reads to act on a node, and its creators to place a new one, is the committed
  // document as it is when the call runs, for the workspace of this render. It writes through the
  // canvas's node writer, which it takes from context and does not return (S7, Decision 8):
  // every consumer takes the writer from context itself.
  const readDocument = useReadCanvasDocument()
  const readInteraction = useReadCanvasInteraction()
  const { requestPersistFlush } = useCanvasDocumentCommands()
  const { updateNodes, updateCanvasDocument } = useCanvasNodeWriter()
  const agentLaunchTokenByNodeIdRef = useRef<Map<string, number>>(new Map())
  const pendingScrollbacksRef = useRef<Map<string, string>>(new Map())
  const { setPendingNodeFocus } = useCanvasUiCommands()

  // A creator asks for its window to be focused; `CanvasEffects` does it once the canvas can take
  // the camera. The request waits in the canvas store of this workspace, so it never fires after the
  // user left the workspace and came back.
  const requestNodeFocus = useCallback(
    (nodeId: string) => {
      const normalizedNodeId = nodeId.trim()
      if (normalizedNodeId.length > 0) {
        setPendingNodeFocus(normalizedNodeId)
      }
    },
    [setPendingNodeFocus],
  )

  const { updateTerminalTitle, clearTerminalAgentOverlay } = useTerminalAgentOverlayMutations()
  const bumpAgentLaunchToken = useCallback((nodeId: string): number => {
    const next = (agentLaunchTokenByNodeIdRef.current.get(nodeId) ?? 0) + 1
    agentLaunchTokenByNodeIdRef.current.set(nodeId, next)
    return next
  }, [])
  const clearAgentLaunchToken = useCallback((nodeId: string): void => {
    agentLaunchTokenByNodeIdRef.current.delete(nodeId)
  }, [])
  const isAgentLaunchTokenCurrent = useCallback((nodeId: string, token: number): boolean => {
    return (agentLaunchTokenByNodeIdRef.current.get(nodeId) ?? 0) === token
  }, [])
  const setNodeScrollback = useScrollbackStore(state => state.setNodeScrollback)
  const closeNode = useCallback(
    async (nodeId: string) => {
      clearAgentLaunchToken(nodeId)

      const target = readDocument().nodes.find(node => node.id === nodeId)
      if (
        target &&
        (target.data.kind === 'terminal' || target.data.kind === 'agent') &&
        resolvedRuntimeSessionId(target.data)
      ) {
        cleanupNodeRuntimeArtifacts(nodeId, resolvedRuntimeSessionId(target.data))
        void killUnownedNodeRuntime(target).catch(() => undefined)
      }
      if (target?.data.kind === 'image' && target.data.image) {
        const deleteCanvasImage = window.opencoveApi?.workspace?.deleteCanvasImage
        if (typeof deleteCanvasImage === 'function') {
          await deleteCanvasImage({ assetId: target.data.image.assetId }).catch(() => undefined)
        }
      }

      if (target?.data.kind === 'website') {
        const closeWebsiteWindow = window.opencoveApi?.websiteWindow?.close
        if (typeof closeWebsiteWindow === 'function') {
          await closeWebsiteWindow({ nodeId }).catch(() => undefined)
        }

        useWebsiteWindowStore.getState().clearNode(nodeId)
      }

      let closedNodeIds: string[] = []
      updateNodes(prevNodes => {
        const now = new Date().toISOString()
        const nextNodes = removeNodeWithRelations({
          prevNodes,
          nodeId,
          target,
          now,
        })
        if (
          prevNodes.some(node => node.id === nodeId) &&
          !nextNodes.some(node => node.id === nodeId)
        ) {
          closedNodeIds = [nodeId]
        }
        return nextNodes
      })
      publishWorkspaceNodesClosed(closedNodeIds)

      // After the closure is announced, as before: the flush follows the write and its publication.
      requestPersistFlush()
    },
    [clearAgentLaunchToken, readDocument, requestPersistFlush, updateNodes],
  )

  // The committed nodes as the document holds them now, never a gesture's live positions: its
  // one caller is the change path's settled move without a drag, when the two agree.
  const normalizePosition = useCallback(
    (nodeId: string, desired: Point, size: Size): Point => {
      return findNearestFreePosition(desired, size, readDocument().nodes, nodeId)
    },
    [readDocument],
  )

  const resizeNode = useCallback(
    (nodeId: string, desiredFrame: NodeFrame) => {
      updateCanvasDocument(
        ({ nodes: documentNodes, spaces: documentSpaces }) => {
          const node = documentNodes.find(item => item.id === nodeId)
          if (!node) {
            return { nodes: documentNodes, spaces: documentSpaces }
          }

          const pluginView =
            node.data.kind === 'plugin' && node.data.plugin
              ? getPluginManifest(node.data.plugin.pluginId)?.view
              : undefined
          const minSize = pluginView
            ? { width: pluginView.minWidth, height: pluginView.minHeight }
            : node.data.kind === 'agent'
              ? resolveAgentNodeMinSize(node.data.agent?.provider)
              : resolveCanonicalNodeMinSize(node.data.kind)
          const resolveDimension = (value: number, fallback: number): number =>
            typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
          const normalizedFrame: NodeFrame = {
            position: {
              x: resolveDimension(desiredFrame.position.x, node.position.x),
              y: resolveDimension(desiredFrame.position.y, node.position.y),
            },
            size: {
              width: Math.max(
                minSize.width,
                resolveDimension(desiredFrame.size.width, node.data.width),
              ),
              height: Math.max(
                minSize.height,
                resolveDimension(desiredFrame.size.height, node.data.height),
              ),
            },
          }

          const resolved = resolveWorkspaceLayoutAfterNodeResize({
            nodeId,
            desiredFrame: normalizedFrame,
            nodes: documentNodes,
            spaces: documentSpaces,
            gap: 0,
          })

          if (!resolved) {
            return { nodes: documentNodes, spaces: documentSpaces }
          }

          return { nodes: resolved.nodes, spaces: resolved.spaces }
        },
        { flush: true },
      )
    },
    [updateCanvasDocument],
  )

  const applyPendingScrollbacks = useCallback(
    (targetNodes: Node<TerminalNodeData>[]) => {
      const pendingScrollbacks = pendingScrollbacksRef.current
      if (pendingScrollbacks.size === 0) {
        return targetNodes
      }

      for (const [nodeId, pending] of pendingScrollbacks.entries()) {
        const node = targetNodes.find(candidate => candidate.id === nodeId)
        if (!node || node.data.kind === 'task') {
          continue
        }

        setNodeScrollback(nodeId, pending)
        persistNodeScrollback(node, pending)
      }

      pendingScrollbacks.clear()
      return targetNodes
    },
    [setNodeScrollback],
  )

  const updateNodeScrollback = useCallback(
    (nodeId: string, scrollback: string) => {
      const node = readDocument().nodes.find(candidate => candidate.id === nodeId)
      if (!node || node.data.kind === 'task') {
        return
      }

      // The drag flag and the pending map belong to the canvas that is shown: its change path
      // applies them. A publish of a workspace that is no longer shown (a terminal of A, after the
      // switch to B) has no drag of its own to wait for, and B's flush would drop it.
      if (readInteraction().nodeDrag.isDragging && isActiveWorkspace(workspaceId)) {
        pendingScrollbacksRef.current.set(nodeId, scrollback)
        return
      }

      setNodeScrollback(nodeId, scrollback)
      persistNodeScrollback(node, scrollback)
    },
    [readDocument, readInteraction, setNodeScrollback, workspaceId],
  )

  const renameTerminalTitle = useCallback(
    (nodeId: string, title: string) => {
      const normalizedTitle = title.trim()
      let unpinnedSessionId: string | null = null

      updateNodes(
        prevNodes => {
          let hasChanged = false

          const nextNodes = prevNodes.map(node => {
            if (!shouldRenameWorkspaceNode(node, nodeId)) {
              return node
            }

            const { title: nextTitle, pinned: nextPinned } = resolveRenamedWorkspaceNodeTitle(
              node,
              normalizedTitle,
            )
            const isPinned = node.data.titlePinnedByUser === true
            if (node.data.title === nextTitle && isPinned === nextPinned) {
              return node
            }

            hasChanged = true
            unpinnedSessionId = isPinned && !nextPinned ? node.data.sessionId : null
            return {
              ...node,
              data: {
                ...node.data,
                title: nextTitle,
                titlePinnedByUser: nextPinned,
              },
            }
          })

          return hasChanged ? nextNodes : prevNodes
        },
        { syncLayout: false, flush: true },
      )

      // A cleared name hands the title back to the session: read the session's title now rather
      // than at its next turn, so an idle window does not stay on "New session".
      if (unpinnedSessionId) {
        notifyTerminalTitleChanged(unpinnedSessionId)
      }
    },
    [updateNodes],
  )

  const { updateNoteText, renameNoteTitle } = useWorkspaceCanvasNoteNodeMutations()
  const { updateRoleProvider, updateRoleInput, appendRoleRunRecord } =
    useWorkspaceCanvasRoleNodeMutations()
  const {
    updateWebsiteUrl,
    setWebsitePinned,
    setWebsiteSession,
    setWebsiteMode,
    setWebsiteFullscreen,
  } = useWorkspaceCanvasWebsiteNodeMutations()

  const setNodeLabelColorOverride = useCallback(
    (nodeIds: readonly string[], labelColorOverride: NodeLabelColorOverride) => {
      const normalizedIds = nodeIds.map(id => id.trim()).filter(id => id.length > 0)
      if (normalizedIds.length === 0) {
        return
      }

      const idSet = new Set(normalizedIds)
      updateNodes(
        prevNodes => {
          let hasChanged = false

          const nextNodes = prevNodes.map(node => {
            if (!idSet.has(node.id)) {
              return node
            }

            const previous = node.data.labelColorOverride ?? null
            if (previous === labelColorOverride) {
              return node
            }

            hasChanged = true
            return {
              ...node,
              data: {
                ...node.data,
                labelColorOverride,
              },
            }
          })

          return hasChanged ? nextNodes : prevNodes
        },
        { syncLayout: false, flush: true },
      )
    },
    [updateNodes],
  )

  const {
    createNodeForSession,
    createNoteNode,
    createTaskNode,
    createRoleNode,
    createImageNode,
    createDocumentNode,
    createFolderNode,
    createWebsiteNode,
    createPluginNode,
  } = useWorkspaceCanvasNodeCreation({
    workspaceId,
    workspacePath,
    onShowMessage,
    onNodeCreated: requestNodeFocus,
    standardWindowSizeBucket,
    browserDefaultMode,
    readAgentSettings,
  })

  return {
    bumpAgentLaunchToken,
    clearAgentLaunchToken,
    isAgentLaunchTokenCurrent,
    closeNode,
    normalizePosition,
    resizeNode,
    applyPendingScrollbacks,
    updateNodeScrollback,
    updateTerminalTitle,
    clearTerminalAgentOverlay,
    renameTerminalTitle,
    setNodeLabelColorOverride,
    updateNoteText,
    renameNoteTitle,
    updateWebsiteUrl,
    setWebsitePinned,
    setWebsiteSession,
    setWebsiteMode,
    setWebsiteFullscreen,
    createNodeForSession,
    createNoteNode,
    createTaskNode,
    createRoleNode,
    updateRoleProvider,
    updateRoleInput,
    appendRoleRunRecord,
    createImageNode,
    createDocumentNode,
    createFolderNode,
    createWebsiteNode,
    createPluginNode,
  }
}
