import {
  listPersistedWorkspaceApprovalRoots,
  normalizeRootPath,
} from '../../../../platform/persistence/sqlite/stateRootApproval'
import type { ApprovedWorkspaceStore } from './ApprovedWorkspaceStore'
import type { ApprovedRootsAdoption } from './ApprovedRootsAdoption'

export { listPersistedWorkspaceApprovalRoots }

const HYDRATION_RETRY_BACKOFF_MS = 250

function normalizeRoots(values: string[]): string[] {
  const seen = new Set<string>()
  const uniqueRoots: string[] = []
  for (const rootPath of values) {
    const normalizedRoot = normalizeRootPath(rootPath)
    if (!normalizedRoot || seen.has(normalizedRoot)) {
      continue
    }

    seen.add(normalizedRoot)
    uniqueRoots.push(normalizedRoot)
  }

  return uniqueRoots
}

export function createPersistedWorkspaceApprovalGate(options: {
  approvedWorkspaces: ApprovedWorkspaceStore
  readAppState: () => Promise<unknown | null>
  /**
   * Without it the gate approves no persisted root: state is data and never approves a root. With
   * it, the roots in state are approved once (state that predates this rule), and again only when
   * the approvals file was lost (#889).
   */
  // @compat approved-roots-startup-adoption
  adoption?: ApprovedRootsAdoption
  extraRoots?: string[]
  onError?: (error: unknown) => void
}): {
  approvedWorkspaces: ApprovedWorkspaceStore
  ready: Promise<void>
} {
  const extraRoots = normalizeRoots(Array.isArray(options.extraRoots) ? options.extraRoots : [])

  let extraRootsRegistered = false
  let hydrated = false
  let hydrationAttempt: Promise<void> | null = null
  let lastFailureAt: number | null = null

  async function registerExtraRoots(): Promise<void> {
    if (extraRootsRegistered) {
      return
    }

    extraRootsRegistered = true
    await Promise.all(
      extraRoots.map(async rootPath => {
        await options.approvedWorkspaces.registerRoot(rootPath)
      }),
    )
  }

  // @compat approved-roots-startup-adoption
  async function adoptPersistedRoots(): Promise<void> {
    const { adoption } = options
    if (!adoption || (await adoption.isComplete())) {
      return
    }

    const appState = await options.readAppState()
    const persistedRoots = normalizeRoots(listPersistedWorkspaceApprovalRoots(appState))

    const { approvedWorkspaces } = options
    await Promise.all(
      persistedRoots.map(async rootPath => {
        // The rejecting registration where the store has one: a root that did not reach its owner
        // must keep the marker unwritten.
        await (approvedWorkspaces.registerRootOrThrow ?? approvedWorkspaces.registerRoot)(rootPath)
      }),
    )
    // Only after every root was approved: a failure above leaves it unmarked and retries.
    await adoption.markComplete()
  }

  async function hydrate(): Promise<void> {
    // Extra roots (for example the test workspace) do not depend on
    // persistence, so register them even when the read below fails.
    await registerExtraRoots()

    await adoptPersistedRoots()
  }

  function ensureHydrated(): Promise<void> {
    if (hydrated) {
      return Promise.resolve()
    }

    if (hydrationAttempt) {
      return hydrationAttempt
    }

    hydrationAttempt = (async () => {
      try {
        // After a failed read, wait a short backoff before reading again so a
        // burst of approval checks cannot hammer a still-starting Worker.
        if (lastFailureAt !== null) {
          const elapsedMs = Date.now() - lastFailureAt
          const waitMs = HYDRATION_RETRY_BACKOFF_MS - elapsedMs
          if (waitMs > 0) {
            await new Promise<void>(resolve => {
              setTimeout(resolve, waitMs)
            })
          }
        }

        await hydrate()
        hydrated = true
        lastFailureAt = null
      } catch (error) {
        lastFailureAt = Date.now()
        options.onError?.(error)
      } finally {
        hydrationAttempt = null
      }
    })()

    return hydrationAttempt
  }

  const ready = ensureHydrated()

  return {
    ready,
    approvedWorkspaces: {
      registerRoot: async rootPath => {
        await ensureHydrated()
        await options.approvedWorkspaces.registerRoot(rootPath)
      },
      registerRoots: async rootPaths => {
        await ensureHydrated()
        const { approvedWorkspaces } = options
        if (approvedWorkspaces.registerRoots) {
          await approvedWorkspaces.registerRoots(rootPaths)
          return
        }
        await Promise.all(
          rootPaths.map(async rootPath => approvedWorkspaces.registerRoot(rootPath)),
        )
      },
      isPathApproved: async targetPath => {
        await ensureHydrated()
        return await options.approvedWorkspaces.isPathApproved(targetPath)
      },
    },
  }
}
