import type { MountDto } from '@shared/contracts/dto'
import type { SpaceBoundary } from '@shared/types/spaceBoundary'
import {
  isPathInsideOrEqual,
  normalizeComparablePath,
  resolveSpaceBoundaryScope,
} from './spaceBoundaryPolicy'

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
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function isPathInside(rootPath: string, targetPath: string): boolean {
  return isPathInsideOrEqual(rootPath, targetPath)
}

export function isSameComparablePath(left: string, right: string): boolean {
  const normalizedLeft = normalizeComparablePath(left)
  return normalizedLeft.length > 0 && normalizedLeft === normalizeComparablePath(right)
}

export function resolveBestMount(mounts: MountDto[], directoryPath: string): MountDto | null {
  const normalizedDirectoryPath = normalizeComparablePath(directoryPath)
  if (normalizedDirectoryPath.length === 0) {
    return mounts[0] ?? null
  }

  const matches = mounts
    .filter(mount => isPathInside(mount.rootPath, normalizedDirectoryPath))
    .sort(
      (left, right) =>
        normalizeComparablePath(right.rootPath).length -
        normalizeComparablePath(left.rootPath).length,
    )

  return matches[0] ?? null
}

export function resolveSpaceMountContext(options: {
  space: SpaceMountContextLike | null
  workspacePath: string
  mounts: MountDto[]
  fallbackToFirstMount?: boolean
  /**
   * `keep`: a Space bound to a remote mount keeps it when its directory is outside the mount root.
   * A null mount means the local filesystem, which is wrong for a Worker's path. The repair hook and
   * the Space explorer pass it; terminal and agent launches keep clearing the binding until #892.
   */
  remote?: 'keep'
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
    }
  }

  const boundaryScope = resolveSpaceBoundaryScope(options.space?.boundary, fallbackMount.mountId)
  const isBoundaryScopeWithinMount =
    boundaryScope !== null && isPathInside(fallbackMount.rootPath, boundaryScope.rootPath)
  const directoryWithinMount =
    rawDirectoryPath !== null && isPathInside(fallbackMount.rootPath, rawDirectoryPath)

  if (
    rawDirectoryPath !== null &&
    currentTargetMountId !== null &&
    mountById !== null &&
    !isBoundaryScopeWithinMount &&
    !directoryWithinMount
  ) {
    if (options.remote === 'keep' && fallbackMount.endpointId !== 'local') {
      return {
        mount: fallbackMount,
        workingDirectory: rawDirectoryPath,
        scope: { rootPath: fallbackMount.rootPath, rootUri: fallbackMount.rootUri },
        repair: null,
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
    }
  }

  const workingDirectory = isBoundaryScopeWithinMount
    ? boundaryScope.rootPath
    : directoryWithinMount
      ? rawDirectoryPath
      : fallbackMount.rootPath
  const scope = isBoundaryScopeWithinMount
    ? {
        rootPath: boundaryScope.rootPath,
        rootUri:
          boundaryScope.rootUri.trim().length > 0 ? boundaryScope.rootUri : fallbackMount.rootUri,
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
  }
}
