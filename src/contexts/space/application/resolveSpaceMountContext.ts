import { toFileUri } from '../../filesystem/domain'
import type { MountDto } from '@shared/contracts/dto'
import type { SpaceBoundary } from '@shared/types/spaceBoundary'
import {
  classifyPathWithinRoot,
  isSameScopePath,
  parseScopePath,
  spellWithinMount,
} from '@shared/utils/mountPathScope'
import { resolveSpaceBoundaryScope } from './spaceBoundaryPolicy'

export interface SpaceMountContextLike {
  directoryPath: string
  targetMountId?: string | null
  boundary?: SpaceBoundary | null
}

export interface ResolvedSpaceMountContext {
  mount: MountDto | null
  workingDirectory: string
  scope: {
    rootPath: string
    rootUri: string
  } | null
  repair: {
    targetMountId: string | null
    directoryPath: string
  } | null
  /**
   * False only for a remote mount whose Space directory is outside its root. The mount stays, the
   * binding is never cleared and nothing is repaired: a launch must refuse instead of running on a
   * filesystem that is not the Worker's. Every other result is true (no mount counts as within).
   */
  withinMount: boolean
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export { isSameScopePath as isSameComparablePath }

/**
 * A Space's directory as its mount spells it, `null` when the mount does not hold it. A directory on
 * another Worker may name the root by its real path (#995). A local one is not rewritten: local
 * worktrees are created, listed and archived by their real path, and a Space whose directory is one
 * runs on this computer without a mount, as it does for a worktree beside the root.
 */
export function spellSpaceDirectory(
  mount: Pick<MountDto, 'endpointId' | 'rootPath' | 'canonicalRootPath'>,
  directory: string,
): string | null {
  return spellWithinMount(
    mount.endpointId === 'local' ? { rootPath: mount.rootPath } : mount,
    directory,
  )
}

/**
 * The mount a directory belongs to when its Space names none. Only the mounts' own spelling counts:
 * two computers can have the same real path, and guessing by it would move a local directory to
 * another Worker.
 */
export function resolveBestMount(mounts: MountDto[], directoryPath: string): MountDto | null {
  if (directoryPath.trim().length === 0) {
    return mounts[0] ?? null
  }

  const matches = mounts
    .filter(mount => classifyPathWithinRoot(mount.rootPath, directoryPath) !== 'outside')
    .sort(
      (left, right) =>
        (parseScopePath(right.rootPath)?.segments.length ?? 0) -
        (parseScopePath(left.rootPath)?.segments.length ?? 0),
    )

  return matches[0] ?? null
}

export function resolveSpaceMountContext(options: {
  space: SpaceMountContextLike | null
  workspacePath: string
  mounts: MountDto[]
  fallbackToFirstMount?: boolean
}): ResolvedSpaceMountContext {
  const mounts = Array.isArray(options.mounts) ? options.mounts : []
  const rawDirectoryPath = normalizeOptionalString(options.space?.directoryPath)
  const fallbackDirectory = rawDirectoryPath ?? options.workspacePath
  const currentTargetMountId = normalizeOptionalString(options.space?.targetMountId)
  const mountById =
    currentTargetMountId !== null
      ? (mounts.find(mount => mount.mountId === currentTargetMountId) ?? null)
      : null
  const inferredMount =
    rawDirectoryPath && (currentTargetMountId === null || mountById === null)
      ? resolveBestMount(mounts, rawDirectoryPath)
      : null
  const fallbackMount =
    mountById ??
    inferredMount ??
    (options.fallbackToFirstMount === true ? (mounts[0] ?? null) : null)

  if (!fallbackMount) {
    return {
      mount: null,
      workingDirectory: fallbackDirectory,
      scope: null,
      repair: null,
      withinMount: true,
    }
  }

  const boundaryScope = resolveSpaceBoundaryScope(options.space?.boundary, fallbackMount.mountId)
  const boundaryScopeRoot =
    boundaryScope !== null ? spellSpaceDirectory(fallbackMount, boundaryScope.rootPath) : null
  const directoryWithinMount =
    rawDirectoryPath !== null ? spellSpaceDirectory(fallbackMount, rawDirectoryPath) : null

  if (
    rawDirectoryPath !== null &&
    currentTargetMountId !== null &&
    mountById !== null &&
    boundaryScopeRoot === null &&
    directoryWithinMount === null
  ) {
    // A Worker's path is never read from this computer's filesystem, which a null mount means, and a
    // launch never rewrites a remote binding (#892): the mount stays and the caller refuses.
    if (fallbackMount.endpointId !== 'local') {
      return {
        mount: fallbackMount,
        workingDirectory: rawDirectoryPath,
        scope: { rootPath: fallbackMount.rootPath, rootUri: fallbackMount.rootUri },
        repair: null,
        withinMount: false,
      }
    }

    return {
      mount: null,
      workingDirectory: rawDirectoryPath,
      scope: null,
      repair: options.space
        ? {
            targetMountId: null,
            directoryPath: rawDirectoryPath,
          }
        : null,
      withinMount: true,
    }
  }

  const workingDirectory = boundaryScopeRoot ?? directoryWithinMount ?? fallbackMount.rootPath
  const scope =
    boundaryScope !== null && boundaryScopeRoot !== null
      ? {
          rootPath: boundaryScopeRoot,
          // The URI follows the path: a root rebased onto the mount's spelling must not keep the
          // old spelling's URI, which the mount fence would refuse (I2).
          rootUri:
            boundaryScopeRoot !== boundaryScope.rootPath
              ? toFileUri(boundaryScopeRoot)
              : boundaryScope.rootUri.trim().length > 0
                ? boundaryScope.rootUri
                : fallbackMount.rootUri,
        }
      : {
          rootPath: fallbackMount.rootPath,
          rootUri: fallbackMount.rootUri,
        }

  const shouldRepairTargetMountId = currentTargetMountId !== fallbackMount.mountId
  const shouldRepairDirectoryPath =
    rawDirectoryPath === null || rawDirectoryPath !== workingDirectory

  return {
    mount: fallbackMount,
    workingDirectory,
    scope,
    repair:
      options.space && (shouldRepairTargetMountId || shouldRepairDirectoryPath)
        ? {
            targetMountId: fallbackMount.mountId,
            directoryPath: workingDirectory,
          }
        : null,
    withinMount: true,
  }
}
