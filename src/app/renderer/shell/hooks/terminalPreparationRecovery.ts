import { approveWorkspaceRoot, mergeHydratedNodes } from '@contexts/workspace/presentation/renderer'
import { mapWithConcurrency } from '@shared/utils/mapWithConcurrency'
import { useAppStore, type AppStoreState } from '../store/useAppStore'
import { mergeHydratedNode, prepareRuntimeNode } from './useHydrateAppState.helpers'

// #427: a terminal or agent window whose folder was not an approved workspace root when it was
// prepared holds `recoveryIssue: 'approved_path_required'` and no session. It is prepared again,
// once per request, when the user asks (Retry), approves the folder, or any root becomes approved;
// never on its own after a failure, so a folder that stays unapproved cannot loop.

type WorkspaceState = AppStoreState['workspaces'][number]
type RuntimeNode = WorkspaceState['nodes'][number]

const nodesBeingPrepared = new Set<string>()

function locateNode(nodeId: string): { workspace: WorkspaceState; node: RuntimeNode } | null {
  for (const workspace of useAppStore.getState().workspaces) {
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

function firstNonEmpty(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const trimmed = typeof value === 'string' ? value.trim() : ''
    if (trimmed.length > 0) {
      return trimmed
    }
  }
  return null
}

function resolveNodeFolder(workspace: WorkspaceState, node: RuntimeNode): string {
  // `agent` is the agent window's own record; a terminal window has none.
  const { agent } = node.data
  return (
    firstNonEmpty(
      agent?.executionDirectory,
      agent?.expectedDirectory,
      node.data.executionDirectory,
      node.data.expectedDirectory,
      workspace.path,
    ) ?? workspace.path
  )
}

export async function retryTerminalPreparation(nodeId: string): Promise<void> {
  if (nodesBeingPrepared.has(nodeId)) {
    return
  }
  const located = locateNode(nodeId)
  if (!located || !hasNoSession(located.node)) {
    return
  }

  const { workspace, node } = located
  nodesBeingPrepared.add(nodeId)
  try {
    const prepared = await prepareRuntimeNode({
      workspaceId: workspace.id,
      workspacePath: workspace.path,
      node,
      agentSettings: useAppStore.getState().agentSettings,
      shouldRequireWorker: true,
    })
    // A Worker that could not be reached says nothing about the folder: the window keeps asking.
    if (!prepared || prepared.data.runtimeSessionBinding?.phase === 'preparing') {
      return
    }

    mergeHydratedNodes(workspace.id, nodes =>
      nodes.map(current => {
        if (current.id !== nodeId || !hasNoSession(current)) {
          return current
        }
        const merged = mergeHydratedNode(current, prepared)
        // The merge keeps a previous issue when the new result has none; this one is cleared by it.
        return {
          ...merged,
          data: { ...merged.data, recoveryIssue: prepared.data.recoveryIssue ?? null },
        }
      }),
    )
  } finally {
    nodesBeingPrepared.delete(nodeId)
  }
}

export async function recoverNodesAwaitingApproval(): Promise<void> {
  const waiting = useAppStore
    .getState()
    .workspaces.flatMap(workspace => workspace.nodes.filter(isAwaitingApproval))
  await mapWithConcurrency(waiting, 4, async node => {
    await retryTerminalPreparation(node.id)
  })
}

export async function approveTerminalFolder(nodeId: string): Promise<void> {
  const located = locateNode(nodeId)
  if (!located) {
    return
  }

  // The existing human-only approval; a failure reaches the caller and nothing is prepared.
  await approveWorkspaceRoot(resolveNodeFolder(located.workspace, located.node))
  await recoverNodesAwaitingApproval()
}
