import { realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { fileSystemOperation } from '../../../../contexts/filesystem/application'
import type { ApprovedWorkspaceStore } from '../../../../contexts/workspace/infrastructure'
import { filesystemCanonicalPathOperation } from '../../../../shared/contracts/controlSurface/operations/domains/filesystem'
import type { MountDto } from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import { normalizeRootAlias } from '../../../../shared/utils/mountPathScope'
import { isUnknownControlSurfaceOperationError } from '../handlers/topologyHandlerPayloads'
import { invokeControlSurface } from '../remote/controlSurfaceHttpClient'
import type { RemoteEndpointConnection } from './topologyEndpointAccess'

/**
 * The real path of a mount's root (#995). The Worker that has the files owns the fact; the topology
 * store remembers it beside `rootPath`. It is an alias for reading paths programs print, never an
 * identity and never a permission (mountPathScope.ts, fileUriScope.ts).
 */

/** Which root a real path belongs to: a mount made again elsewhere is another root. */
export type MountRootRef = Pick<MountDto, 'mountId' | 'endpointId' | 'rootPath'>

/** Reads the real path of a root; `null` when the Worker cannot say, throws when it did not answer. */
export type ReadCanonicalRoot = (root: MountRootRef) => Promise<string | null>

/** An answer is asked again after this long, so a link pointed elsewhere heals without a restart. */
export const CANONICAL_ROOT_CHECK_INTERVAL_MS = 60_000
/** Only a path outside the root's spelling waits for this; it is refused when no answer comes. */
const CANONICAL_ROOT_TIMEOUT_MS = 5_000

export function createMountCanonicalRoots(deps: {
  read: ReadCanonicalRoot
  /** The remembered real path; `undefined` when this root is not a mount (any more). */
  recall: (root: MountRootRef) => string | null | undefined
  remember: (root: MountRootRef, canonicalRootPath: string | null) => Promise<void>
}): { check: (root: MountRootRef) => Promise<string | null> } {
  const checkedAt = new Map<string, number>()
  const running = new Map<string, Promise<string | null>>()

  const read = async (key: string, root: MountRootRef): Promise<string | null> => {
    let answer: string | null
    try {
      answer = await deps.read(root)
    } catch {
      // No answer is not "no alias": the last known path holds, and the next request asks again.
      return deps.recall(root) ?? null
    }
    const canonicalRootPath = normalizeRootAlias(root.rootPath, answer)
    const recalled = deps.recall(root)
    if (recalled === undefined) {
      return null
    }
    const remembered =
      recalled === canonicalRootPath ||
      (await deps.remember(root, canonicalRootPath).then(
        () => true,
        () => false,
      ))
    if (remembered) {
      checkedAt.set(key, performance.now())
    }
    return canonicalRootPath
  }

  return {
    check: async root => {
      const key = JSON.stringify([root.mountId, root.endpointId, root.rootPath])
      const recalled = deps.recall(root)
      if (recalled === undefined) {
        checkedAt.delete(key)
        return null
      }
      const last = checkedAt.get(key)
      if (last !== undefined && performance.now() - last < CANONICAL_ROOT_CHECK_INTERVAL_MS) {
        return recalled
      }
      const current =
        running.get(key) ??
        read(key, root).finally(() => {
          running.delete(key)
        })
      running.set(key, current)
      return await current
    },
  }
}

/**
 * The real path of an approved directory on this computer. Both spellings have to be approved, so
 * asking never tells where a symlink inside an approved root leads.
 */
export async function resolveApprovedCanonicalPath(
  approvedWorkspaces: Pick<ApprovedWorkspaceStore, 'isPathApproved'>,
  path: string,
): Promise<string> {
  const assertApproved = async (candidate: string) => {
    if (!isAbsolute(candidate) || !(await approvedWorkspaces.isPathApproved(candidate))) {
      throw createAppError('common.approved_path_required', {
        debugMessage: 'filesystem.canonicalPath path is outside approved roots',
      })
    }
  }
  await assertApproved(path)
  const canonicalPath = await fileSystemOperation('filesystem.stat_failed', () => realpath(path))
  await assertApproved(canonicalPath)
  return canonicalPath
}

/** Asks the Worker that has the root's files: this one, or the mount's endpoint. */
export async function readMountCanonicalRoot(
  root: MountRootRef,
  deps: {
    approvedWorkspaces: Pick<ApprovedWorkspaceStore, 'isPathApproved'>
    resolveConnection: (endpointId: string) => Promise<RemoteEndpointConnection | null>
  },
): Promise<string | null> {
  if (root.endpointId === 'local') {
    return await resolveApprovedCanonicalPath(deps.approvedWorkspaces, root.rootPath)
  }
  const connection = await deps.resolveConnection(root.endpointId)
  if (!connection) {
    throw createAppError('worker.unavailable')
  }
  const { result } = await invokeControlSurface(
    connection,
    {
      kind: filesystemCanonicalPathOperation.kind,
      id: filesystemCanonicalPathOperation.id,
      payload: { path: root.rootPath },
    },
    { timeoutMs: CANONICAL_ROOT_TIMEOUT_MS },
  )
  if (!result) {
    throw createAppError('worker.unavailable')
  }
  if (result.ok === false) {
    // @compat mount-canonical-root-peer
    if (isUnknownControlSurfaceOperationError(result.error, filesystemCanonicalPathOperation.id)) {
      return null
    }
    throw createAppError(result.error)
  }
  const { path } = result.value as { path?: unknown }
  return typeof path === 'string' ? path : null
}
