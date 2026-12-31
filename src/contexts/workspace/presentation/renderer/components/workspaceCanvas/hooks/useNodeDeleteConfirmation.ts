import { useCallback } from 'react'
import { useTranslation, type TranslateFn } from '@app/renderer/i18n'
import type { Node } from '@xyflow/react'
import type { TerminalNodeData, WorkspaceNodeKind, WorkspaceSpaceState } from '../../../types'
import {
  resolveAgentPresentationProvider,
  resolvePresentedNodeKind,
} from '../../../utils/agentPresentation'
import {
  findLinkedTaskTitleForAgent,
  resolveAgentTitlePresentation,
  resolveAgentWindowTitle,
} from '../../../utils/agentTitle'
import type { NodeDeleteConfirmationState } from '../types'
import {
  resolveUnfinishedAgentRun,
  type UnfinishedAgentRun,
} from '@contexts/workspace/domain/workspaceNodeRuntimeStatus'
import {
  useCanvasUiCommands,
  useReadCanvasDocument,
  useReadCanvasUi,
} from '../../../store/canvasStoreContext'

interface UseNodeDeleteConfirmationParams {
  closeNode: (nodeId: string) => Promise<void>
}

function uniqNodeIds(nodeIds: readonly string[]): string[] {
  return [...new Set(nodeIds)]
}

/** What the header of a window without a title says. */
const UNTITLED_KEYS: Partial<Record<WorkspaceNodeKind, string>> = {
  agent: 'terminalNode.newSessionTitle',
  terminal: 'terminalNode.untitledTitle',
  note: 'noteNode.untitledTitle',
  task: 'taskNode.untitledTitle',
}

/** The name the person sees in the header. An agent keeps the title of its launch, which is not shown. */
function resolveShownTitle(
  nodes: readonly Node<TerminalNodeData>[],
  node: Node<TerminalNodeData>,
  t: TranslateFn,
): string {
  const provider = resolveAgentPresentationProvider(node.data)
  const hasNoTitleYet =
    resolveAgentTitlePresentation(node.data, t('common.defaultModel'))?.kind === 'placeholder' &&
    !findLinkedTaskTitleForAgent(nodes, node.id, null)
  const title = provider ? resolveAgentWindowTitle(nodes, node, provider) : node.data.title
  if (title.trim().length > 0 && !hasNoTitleYet) {
    return title
  }
  const untitledKey = UNTITLED_KEYS[resolvePresentedNodeKind(node.data)]
  return untitledKey ? t(untitledKey) : title
}

function resolveNodeDeleteConfirmationState({
  nodeIds,
  nodes,
  spaces,
  t,
  unfinishedAgentRun = null,
}: {
  nodeIds: readonly string[]
  nodes: Node<TerminalNodeData>[]
  spaces: WorkspaceSpaceState[]
  t: TranslateFn
  unfinishedAgentRun?: UnfinishedAgentRun | null
}): NodeDeleteConfirmationState | null {
  const normalizedNodeIds = uniqNodeIds(nodeIds).filter(nodeId =>
    nodes.some(node => node.id === nodeId),
  )
  if (normalizedNodeIds.length === 0) {
    return null
  }

  const primaryNode = nodes.find(node => node.id === normalizedNodeIds[0])
  if (!primaryNode) {
    return null
  }

  const nodeIdSet = new Set(nodes.map(node => node.id))
  const deletingNodeIdSet = new Set(normalizedNodeIds)
  const emptyingSpaces = spaces
    .filter(space => {
      const ownedNodeIds = space.nodeIds.filter(nodeId => nodeIdSet.has(nodeId))
      return (
        ownedNodeIds.length > 0 &&
        ownedNodeIds.some(nodeId => deletingNodeIdSet.has(nodeId)) &&
        ownedNodeIds.every(nodeId => deletingNodeIdSet.has(nodeId))
      )
    })
    .map(space => ({
      id: space.id,
      name: space.name,
    }))

  return {
    nodeIds: normalizedNodeIds,
    primaryNodeKind: primaryNode.data.kind,
    primaryNodeTitle: resolveShownTitle(nodes, primaryNode, t),
    emptyingSpaces,
    unfinishedAgentRun,
  }
}

export function useWorkspaceCanvasNodeDeleteConfirmation({
  closeNode,
}: UseNodeDeleteConfirmationParams): {
  confirmNodeDelete: () => Promise<void>
  requestNodeClose: (nodeId: string) => Promise<void>
  requestNodeDelete: (nodeIds: readonly string[]) => void
  requestShortcutClose: (nodeId: string) => Promise<void>
} {
  const { t } = useTranslation()
  const ui = useCanvasUiCommands()
  const readUi = useReadCanvasUi()
  const readDocument = useReadCanvasDocument()

  // The nodes and the Spaces are read when a request is made, not subscribed to: the list is the
  // one the user sees at the moment they ask.
  const requestNodeDelete = useCallback(
    (nodeIds: readonly string[]) => {
      const { nodes, spaces } = readDocument()
      const nextConfirmation = resolveNodeDeleteConfirmationState({ nodeIds, nodes, spaces, t })
      if (!nextConfirmation) {
        return
      }

      ui.openDialog('nodeDeleteConfirmation', nextConfirmation)
    },
    [readDocument, t, ui],
  )

  const confirmNodeDelete = useCallback(async () => {
    const nodeDeleteConfirmation = readUi().nodeDeleteConfirmation
    if (!nodeDeleteConfirmation) {
      return
    }

    await nodeDeleteConfirmation.nodeIds.reduce<Promise<void>>(
      (promise, nodeId) => promise.then(() => closeNode(nodeId)),
      Promise.resolve(),
    )

    ui.closeDialog('nodeDeleteConfirmation')
  }, [closeNode, readUi, ui])

  const requestNodeClose = useCallback(
    async (nodeId: string) => {
      const { nodes, spaces } = readDocument()
      const nextConfirmation = resolveNodeDeleteConfirmationState({
        nodeIds: [nodeId],
        nodes,
        spaces,
        t,
      })
      if (!nextConfirmation) {
        return
      }

      await closeNode(nodeId)
    },
    [closeNode, readDocument, t],
  )

  // Closing a window ends its Agent's run, which cannot be brought back in the same state. The
  // shortcut is easily pressed by accident (Ctrl+W deletes a word in a shell), so it asks first; a
  // click on the header's close button is deliberate and does not (requestNodeClose).
  const requestShortcutClose = useCallback(
    async (nodeId: string) => {
      const { nodes, spaces } = readDocument()
      const target = nodes.find(node => node.id === nodeId)
      const unfinishedAgentRun = target ? resolveUnfinishedAgentRun(target.data) : null
      const question = unfinishedAgentRun
        ? resolveNodeDeleteConfirmationState({
            nodeIds: [nodeId],
            nodes,
            spaces,
            t,
            unfinishedAgentRun,
          })
        : null
      if (question) {
        ui.openDialog('nodeDeleteConfirmation', question)
        return
      }

      await requestNodeClose(nodeId)
    },
    [readDocument, requestNodeClose, t, ui],
  )

  return {
    confirmNodeDelete,
    requestNodeClose,
    requestNodeDelete,
    requestShortcutClose,
  }
}
