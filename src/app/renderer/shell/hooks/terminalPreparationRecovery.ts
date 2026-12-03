import {
  approveWorkspaceRoot,
  killPreparedSession,
  mergeHydratedNodes,
} from '@contexts/workspace/presentation/renderer'
import { mapWithConcurrency } from '@shared/utils/mapWithConcurrency'
import { useAppStore, type AppStoreState } from '../store/useAppStore'
import { mergeHydratedNode, prepareRuntimeNode } from './useHydrateAppState.helpers'

// #427: a terminal or agent window that could not start holds no session. When its folder was not
// an approved workspace root it also holds `recoveryIssue: 'approved_path_required'`. It is
// prepared again, once per request, when the user asks (Retry), approves the folder, or any root
// becomes approved; never on its own after a failure, so a folder that stays unapproved cannot loop.
// A session started for a window that is gone by the time the Worker answers is stopped.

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

async function stopUnownedSession(sessionId: string): Promise<void> {
  if (sessionId.trim().length > 0) {
    await killPreparedSession(sessionId).catch(() => undefined)
  }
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
    })
    if (!prepared) {
      throw new Error('The Worker is not available to start this window.')
    }
    const preparedSessionId = prepared.data.sessionId
    // A Worker that could not be reached says nothing about the window: it keeps what it had and
    // the caller is told why.
    if (prepared.data.runtimeSessionBinding?.phase === 'preparing') {
      throw new Error(prepared.data.lastError ?? 'The Worker could not be reached.')
    }

    // After the await the window may be gone, or may have another session: the same workspace and
    // an empty session are what the result was made for.
    let merged = false
    mergeHydratedNodes(workspace.id, nodes =>
      nodes.map(current => {
        if (current.id !== nodeId || !hasNoSession(current)) {
          return current
        }
        merged = true
        const next = mergeHydratedNode(current, prepared)
        // The merge keeps a previous issue when the new result has none; this one is cleared by it.
        return {
          ...next,
          data: { ...next.data, recoveryIssue: prepared.data.recoveryIssue ?? null },
        }
      }),
    )
    // A window that already holds this very session (a concurrent hydration reattached it) owns
    // it: only a session no window holds is stopped.
    if (!merged) {
      const holder = locateNode(workspace.id, nodeId)?.node
      const isHeldByWindow =
        prepared.data.isLiveSessionReattach === true ||
        holder?.data.sessionId.trim() === preparedSessionId.trim()
      if (!isHeldByWindow) {
        await stopUnownedSession(preparedSessionId)
      }
    }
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
    throw new Error('This window no longer names that folder.')
  }

  await approveWorkspaceRoot(named)
  await recoverNodesAwaitingApproval()
}
