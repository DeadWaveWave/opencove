import { ensurePersistedWorkspace } from '@contexts/workspace/presentation/renderer/utils/persistence/ensure'
import type {
  PersistedWorkspaceState,
  WorkspaceState,
} from '@contexts/workspace/presentation/renderer/types'
import { toPersistedState } from '@contexts/workspace/presentation/renderer/utils/persistence/toPersistedState'
import { isNodeGuardedFromSyncOverwrite } from '@contexts/workspace/presentation/renderer/utils/syncNodeGuards'
import { normalizeDurableNode } from '@shared/sync/durableNode'
import { mergeNodeNaming, mergePersistedNode } from '@shared/sync/mergePersistedNode'
import type { NormalizedPersistedNodeContract } from '@shared/contracts/normalizedPersistedAppState'
import { normalizeFolderNodeData } from '@shared/utils/folderNodeData'

function folderView(node: NormalizedPersistedNodeContract) {
  if (node.kind !== 'folder') {
    return null
  }
  return normalizeFolderNodeData(node.task)
}

/** Without an ancestor, preserve explicit view edits without copying unrelated durable content. */
function mergeUnacknowledgedView(
  latest: NormalizedPersistedNodeContract,
  local: NormalizedPersistedNodeContract,
): NormalizedPersistedNodeContract {
  const folder = folderView(latest)
  const localFolder = folderView(local)
  return {
    ...latest,
    ...mergeNodeNaming(latest, local),
    position: local.position,
    task:
      folder && localFolder && folder.rootUri === localFolder.rootUri
        ? {
            ...folder,
            uri: localFolder.uri,
            viewMode: localFolder.viewMode,
            expandedDirectoryUris: localFolder.expandedDirectoryUris,
          }
        : latest.task,
  }
}

/** Guards preserve local deltas, not stale copies of unrelated shared fields. */
export function rebaseGuardedNodesForSync(
  latest: PersistedWorkspaceState,
  local: WorkspaceState | undefined,
  base: PersistedWorkspaceState | undefined,
): PersistedWorkspaceState {
  if (!local || !local.nodes.some(node => isNodeGuardedFromSyncOverwrite(node.id))) {
    return latest
  }
  const localNodes = new Map(
    toPersistedState([local], local.id).workspaces[0].nodes.map(node => [node.id, node]),
  )
  const baseNodes = new Map(base?.nodes.map(node => [node.id, node]) ?? [])
  // The merge compares durable nodes: a hydrated terminal carries its agent in another field.
  const rebased = ensurePersistedWorkspace({
    ...latest,
    nodes: latest.nodes.map(node => {
      const localNode = isNodeGuardedFromSyncOverwrite(node.id)
        ? normalizeDurableNode(localNodes.get(node.id))
        : null
      const latestNode = localNode && normalizeDurableNode(node)
      if (!localNode || !latestNode) {
        return node
      }
      const baseNode = normalizeDurableNode(baseNodes.get(node.id))
      return baseNode
        ? mergePersistedNode(latestNode, localNode, baseNode)
        : mergeUnacknowledgedView(latestNode, localNode)
    }),
  })
  if (!rebased) {
    throw new Error('Invalid guarded workspace rebase.')
  }
  return rebased
}
