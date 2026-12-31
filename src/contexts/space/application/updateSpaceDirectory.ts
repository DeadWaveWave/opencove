import type { MountDto } from '../../../shared/contracts/dto'
import type { SpaceBoundary } from '../../../shared/types/spaceBoundary'
import { EMPTY_SPACE_BOUNDARY } from '../../../shared/types/spaceBoundary'
import { resolveSpaceDirectory, type RootCanvasDirectory } from './rootCanvasDirectory'
import { resolveSpaceMountContext } from './resolveSpaceMountContext'
import { collectSpaceSubtreeIds } from './spaceTree'
import { replaceBoundaryScopeRoot, resolveSpaceBoundaryScope } from './spaceBoundaryPolicy'

export interface UpdateSpaceDirectoryOptions {
  markNodeDirectoryMismatch?: boolean
  archiveSpace?: boolean
  renameSpaceTo?: string
  targetMountId?: string | null
  /**
   * The project's mounts. With them, and no explicit `targetMountId`, a Space whose new directory is
   * outside its local mount's root has no mount (the one mount invariant). A remote binding is never
   * cleared by a directory write.
   */
  mounts?: MountDto[]
}

export interface SpaceDirectoryRecord {
  id: string
  name: string
  directoryPath: string
  targetMountId?: string | null
  parentSpaceId?: string | null
  boundary?: SpaceBoundary | null
  nodeIds: string[]
}

export interface SpaceDirectoryUpdateResult<TSpace extends SpaceDirectoryRecord> {
  nextSpaces: TSpace[]
  archiveSpace: boolean
  markNodeDirectoryMismatch: boolean
  targetNodeIds: Set<string>
  /** `null`: the Space had no directory of its own. */
  previousDirectoryPath: string | null
  nextDirectoryPath: string
}

export function computeSpaceDirectoryUpdate<TSpace extends SpaceDirectoryRecord>({
  rootDirectory,
  spaces,
  spaceId,
  directoryPath,
  options,
}: {
  rootDirectory: RootCanvasDirectory | null
  spaces: TSpace[]
  spaceId: string
  directoryPath: string
  options?: UpdateSpaceDirectoryOptions
}): SpaceDirectoryUpdateResult<TSpace> | null {
  const targetSpace = spaces.find(space => space.id === spaceId) ?? null
  if (!targetSpace) {
    return null
  }

  const previousEffectiveDirectory = resolveSpaceDirectory(targetSpace, rootDirectory)

  const archiveSpace = options?.archiveSpace === true
  const markNodeDirectoryMismatch = options?.markNodeDirectoryMismatch === true
  const renameSpaceTo = options?.renameSpaceTo?.trim()
  const targetMountId = Object.prototype.hasOwnProperty.call(options ?? {}, 'targetMountId')
    ? (options?.targetMountId ?? null)
    : options?.mounts &&
        resolveSpaceMountContext({
          space: { ...targetSpace, directoryPath },
          workspacePath: rootDirectory ?? '',
          mounts: options.mounts,
        }).repair?.targetMountId === null
      ? null
      : undefined
  const removedSpaceIds = archiveSpace ? collectSpaceSubtreeIds(spaces, spaceId) : new Set()
  const cascadedSpaceIds = archiveSpace
    ? new Set<string>()
    : collectInheritedDirectoryDescendantIds({
        spaces,
        parentSpaceId: spaceId,
        previousDirectoryPath: previousEffectiveDirectory,
      })
  const targetNodeIds = new Set(
    spaces
      .filter(
        space =>
          space.id === spaceId || removedSpaceIds.has(space.id) || cascadedSpaceIds.has(space.id),
      )
      .flatMap(space => space.nodeIds),
  )

  const nextSpaces = archiveSpace
    ? spaces.filter(space => !removedSpaceIds.has(space.id))
    : spaces.map(space =>
        space.id === spaceId || cascadedSpaceIds.has(space.id)
          ? updateSpaceDirectoryProjection({
              space,
              directoryPath,
              renameSpaceTo: space.id === spaceId ? renameSpaceTo : null,
              targetMountId,
            })
          : space,
      )

  return {
    nextSpaces,
    archiveSpace,
    markNodeDirectoryMismatch,
    targetNodeIds,
    previousDirectoryPath: targetSpace.directoryPath.trim() ? targetSpace.directoryPath : null,
    nextDirectoryPath: directoryPath,
  }
}

function collectInheritedDirectoryDescendantIds<TSpace extends SpaceDirectoryRecord>({
  spaces,
  parentSpaceId,
  previousDirectoryPath,
}: {
  spaces: TSpace[]
  parentSpaceId: string
  previousDirectoryPath: string | null
}): Set<string> {
  const result = new Set<string>()
  const previous = previousDirectoryPath?.trim()
  if (!previous) {
    return result
  }

  let changed = true
  while (changed) {
    changed = false
    for (const space of spaces) {
      const parentMatches =
        space.parentSpaceId === parentSpaceId ||
        (space.parentSpaceId !== null &&
          space.parentSpaceId !== undefined &&
          result.has(space.parentSpaceId))
      if (!parentMatches || result.has(space.id)) {
        continue
      }

      const scope = resolveSpaceBoundaryScope(space.boundary, space.targetMountId)
      const inheritedDirectory =
        space.directoryPath.trim() === previous || scope?.rootPath.trim() === previous
      if (!inheritedDirectory) {
        continue
      }

      result.add(space.id)
      changed = true
    }
  }

  return result
}

function updateSpaceDirectoryProjection<TSpace extends SpaceDirectoryRecord>({
  space,
  directoryPath,
  renameSpaceTo,
  targetMountId,
}: {
  space: TSpace
  directoryPath: string
  renameSpaceTo?: string | null
  targetMountId?: string | null
}): TSpace {
  const hasTargetMountOverride = targetMountId !== undefined
  const hasTargetMountField = Object.prototype.hasOwnProperty.call(space, 'targetMountId')
  const nextTargetMountId = hasTargetMountOverride ? targetMountId : (space.targetMountId ?? null)
  const nextBoundary =
    nextTargetMountId === null
      ? { ...EMPTY_SPACE_BOUNDARY }
      : replaceBoundaryScopeRoot({
          boundary: space.boundary,
          mountId: nextTargetMountId,
          rootPath: directoryPath,
        })

  const nextSpace = {
    ...space,
    directoryPath,
    boundary: nextBoundary,
    name: renameSpaceTo && renameSpaceTo.length > 0 ? renameSpaceTo : space.name,
  }

  return (
    hasTargetMountOverride || hasTargetMountField
      ? { ...nextSpace, targetMountId: nextTargetMountId }
      : nextSpace
  ) as TSpace
}
