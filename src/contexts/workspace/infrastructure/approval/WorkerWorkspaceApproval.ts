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
    // Adoption: the Worker is the owner, so a forward that fails is not approved, however Main
    // falls back for everyone else.
    registerRootOrThrow: async rootPath => {
      if (!(await approveInWorker(rootPath))) {
        throw new Error('The Worker did not approve the root.')
      }
      await localStore.registerRoot(rootPath, { persist: false })
    },
  }
}
