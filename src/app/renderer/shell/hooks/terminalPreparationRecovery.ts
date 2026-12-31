import { approveWorkspaceRoot } from '@contexts/workspace/presentation/renderer'
import { translate } from '@app/renderer/i18n'
import { createAppError } from '@shared/errors/appError'
import { mapWithConcurrency } from '@shared/utils/mapWithConcurrency'
import { useAppStore, type AppStoreState } from '../store/useAppStore'
import { placePreparedNode } from './placePreparedNode'
import { mergeHydratedNode, prepareRuntimeNode } from './useHydrateAppState.helpers'

// #427: a terminal or agent window that could not start holds no session. When its folder was not
// an approved workspace root it also holds `recoveryIssue: 'approved_path_required'`. It is
// prepared again, once per request, when the user asks (Retry), approves the folder, or any root
// becomes approved; never on its own after a failure, so a folder that stays unapproved cannot loop.

type WorkspaceState = AppStoreState['workspaces'][number]
type RuntimeNode = WorkspaceState['nodes'][number]

function locateNode(
  workspaceId: string | null,
  nodeId: string,
): { workspace: WorkspaceState; node: RuntimeNode } | null {
  for (const workspace of useAppStore.getState().workspaces) {
    if (workspaceId !== null && workspace.id !== workspaceId) {
      continue
    }
    const node = workspace.nodes.find(candidate => candidate.id === nodeId)
    if (node) {
      return { workspace, node }
    }
  }
  return null
}

function hasNoSession(node: RuntimeNode): boolean {
  return node.data.sessionId.trim().length === 0
}

function isAwaitingApproval(node: RuntimeNode): boolean {
  return node.data.recoveryIssue === 'approved_path_required' && hasNoSession(node)
}

function nodeFolder(node: RuntimeNode): string {
  return node.data.executionDirectory?.trim() ?? ''
}

export async function retryTerminalPreparation(nodeId: string): Promise<void> {
  if (useAppStore.getState().nodesBeingPrepared.has(nodeId)) {
    return
  }
  const located = locateNode(null, nodeId)
  if (!located || !hasNoSession(located.node)) {
    return
  }

  const { workspace, node } = located
  useAppStore.getState().setNodeBeingPrepared(nodeId, true)
  try {
    const prepared = await prepareRuntimeNode({
      workspaceId: workspace.id,
      workspacePath: workspace.path,
      node,
      agentSettings: useAppStore.getState().agentSettings,
      shouldRequireWorker: true,
      startAgain: true,
    })
    if (!prepared) {
      throw createAppError('worker.unavailable')
    }
    // A Worker that could not be reached says nothing about the window: it keeps what it had and
    // the caller is told why.
    if (prepared.data.runtimeSessionBinding?.phase === 'preparing') {
      throw prepared.data.lastError
        ? new Error(prepared.data.lastError)
        : createAppError('worker.unavailable')
    }

    await placePreparedNode({
      workspaceId: workspace.id,
      prepared,
      canTake: hasNoSession,
      // The merge keeps a previous issue when the new result has none; this one is cleared by it.
      merge: (current, next) => {
        const merged = mergeHydratedNode(current, next)
        return {
          ...merged,
          data: { ...merged.data, recoveryIssue: next.data.recoveryIssue ?? null },
        }
      },
    })
  } finally {
    useAppStore.getState().setNodeBeingPrepared(nodeId, false)
  }
}

export async function recoverNodesAwaitingApproval(): Promise<void> {
  const waiting = useAppStore
    .getState()
    .workspaces.flatMap(workspace => workspace.nodes.filter(isAwaitingApproval))
  await mapWithConcurrency(waiting, 4, async node => {
    // One window that cannot be prepared keeps its own prompt and error; the others go on.
    await retryTerminalPreparation(node.id).catch(() => undefined)
  })
}

/**
 * Approves `folder`, the folder the window names, through the human-only approval, then prepares
 * the windows waiting for approval. It approves that path and no other: the window must still name
 * it.
 */
export async function approveTerminalFolder(nodeId: string, folder: string): Promise<void> {
  const located = locateNode(null, nodeId)
  const named = located ? nodeFolder(located.node) : ''
  if (!located || named.length === 0 || named !== folder.trim()) {
    throw new Error(translate('messages.windowFolderChanged'))
  }

  await approveWorkspaceRoot(named)
  await recoverNodesAwaitingApproval()
}
