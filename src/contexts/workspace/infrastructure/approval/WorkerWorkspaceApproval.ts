import type {
  ApprovedWorkspaceStore,
  CacheableApprovedWorkspaceStore,
} from './ApprovedWorkspaceStoreCore'

export function createWorkerWorkspaceApproval(
  localStore: CacheableApprovedWorkspaceStore,
  approveInWorker: (rootPath: string) => Promise<boolean>,
): ApprovedWorkspaceStore {
  return {
    isPathApproved: localStore.isPathApproved,
    registerRoot: async rootPath => {
      let accepted = false
      try {
        accepted = await approveInWorker(rootPath)
      } catch {
        // An unavailable Worker leaves Main responsible for persisting approval.
      }
      // A successful Worker is the sole writer. Main needs only its local cache;
      // after fallback, the Worker discovers the shared file on its next miss.
      await localStore.registerRoot(rootPath, { persist: !accepted })
    },
  }
}
