import type { NodeControlAppStateStore } from '../../../../contexts/workspace/application'
import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import { normalizePersistedAppState } from '../../../../platform/persistence/sqlite/normalize'

export function toNodeControlStateStore(store: PersistenceStore): NodeControlAppStateStore {
  return {
    nodeLineage: store.nodeLineage,
    commitCreatedNodeState: store.commitCreatedNodeState,
    readAppState: async () => normalizePersistedAppState(await store.readAppState()),
    isAppStateRevisionCurrent: store.isAppStateRevisionCurrent,
    readAppStateRevision: store.readAppStateRevision,
    writeAppState: store.writeAppState,
    isRuntimeReferenced: store.isManagedClaudeRuntimeReferenced,
    isManagedNode: store.observeManagedClaudeNode
      ? id => Boolean(store.observeManagedClaudeNode!(id).binding)
      : undefined,
  }
}
