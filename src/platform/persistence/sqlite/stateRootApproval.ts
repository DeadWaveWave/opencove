import { normalizePersistedAppState } from './normalize'

/**
 * The approve-roots port of the state-write boundary (#427). A full-access writer of workspace
 * state (the Worker's `sync.writeState` and `sync.writeWorkspaceStateRaw`, Main's
 * `persistence.writeWorkspaceStateRaw`) is built with it and awaits it before the write reaches the
 * store, so no reader can see a state whose workspace roots are not approved yet. The Worker's
 * approved-roots store owns approval; this is only the seam the writers cannot be built without.
 *
 * Accepted residual: approval runs after the write's own checks (revision, schema, size) but before
 * the store's transactional ones, so a store-level rejection (identity conflict, io, a revision bump
 * during the awaited approval) leaves the roots approved without the write. That is accepted:
 * approval is idempotent and only grows, the caller is already a full-access writer, and the next
 * successful write or the startup gate would approve the same roots.
 */
export type ApproveStateRoots = (state: unknown) => Promise<void>

export function normalizeRootPath(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/** The paths of a persisted state that are workspace roots: each workspace path and Space directory. */
export function listPersistedWorkspaceApprovalRoots(appState: unknown): string[] {
  const normalized = normalizePersistedAppState(appState)
  if (!normalized) {
    return []
  }

  const seen = new Set<string>()
  const roots: string[] = []

  for (const workspace of normalized.workspaces) {
    const rootPath = normalizeRootPath(workspace.path)
    if (rootPath && !seen.has(rootPath)) {
      seen.add(rootPath)
      roots.push(rootPath)
    }

    for (const space of workspace.spaces) {
      const directoryPath = normalizeRootPath(space.directoryPath)
      if (!directoryPath || seen.has(directoryPath)) {
        continue
      }

      seen.add(directoryPath)
      roots.push(directoryPath)
    }
  }

  return roots
}

/**
 * The port the Worker and Main build their state writers with: the roots the startup gate would
 * approve from this state, approved by the writer itself so the rule no longer races mount repair.
 */
export function createStateRootApprover(approvedWorkspaces: {
  registerRoot: (rootPath: string) => Promise<void>
  registerRoots?: (rootPaths: string[]) => Promise<void>
}): ApproveStateRoots {
  return async state => {
    const roots = listPersistedWorkspaceApprovalRoots(state)
    // Fail-closed: this settles only when every root is approved, and rejects when one cannot be.
    if (approvedWorkspaces.registerRoots) {
      await approvedWorkspaces.registerRoots(roots)
      return
    }

    await Promise.all(roots.map(async rootPath => await approvedWorkspaces.registerRoot(rootPath)))
  }
}

export function assertApproveStateRoots(
  approveStateRoots: unknown,
  boundary: string,
): asserts approveStateRoots is ApproveStateRoots {
  if (typeof approveStateRoots !== 'function') {
    throw new TypeError(`${boundary} requires the approveStateRoots port`)
  }
}

/**
 * A raw state is only parsed here to find its roots. Text that is not JSON approves nothing and is
 * left to the store, whose validation stays authoritative for what is written.
 */
export async function approveRawStateRoots(
  approveStateRoots: ApproveStateRoots,
  raw: string,
): Promise<void> {
  let state: unknown
  try {
    state = JSON.parse(raw) as unknown
  } catch {
    return
  }

  await approveStateRoots(state)
}
