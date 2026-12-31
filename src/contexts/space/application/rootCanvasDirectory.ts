import type { MountDto } from '../../../shared/contracts/dto'
import { isAllocateProjectPlaceholderPath } from '../../../shared/utils/projectPlaceholderPath'
import type { SpaceDirectoryLike } from './resolveSpaceWorkingDirectory'

declare const rootCanvasDirectoryBrand: unique symbol

/**
 * The directory a new window on the root canvas starts in. It is not the project's path: a project
 * without a local folder has an allocated metadata directory there (#981). Only
 * `resolveRootCanvasDirectory` makes one, so what compares or records a window's directory cannot
 * be handed `workspace.path` instead.
 */
export type RootCanvasDirectory = string & { readonly [rootCanvasDirectoryBrand]: true }

declare const unrecordedWindowDirectoryBrand: unique symbol

/** Only `resolveUnrecordedWindowDirectory` makes one. */
export type UnrecordedWindowDirectory = string & {
  readonly [unrecordedWindowDirectoryBrand]: true
}

/**
 * The root of the default location, the first mount, also in a project with a local folder. Only
 * without a known location (the mounts were not listed yet, `mounts: null`, or there is none) it is
 * the project's own folder, and `null` in a project that has none: what depends on it then asks,
 * refuses and writes nothing. `resolveLaunchLocation` starts a new window here.
 */
export function resolveRootCanvasDirectory({
  projectId,
  workspacePath,
  mounts,
}: {
  projectId: string
  workspacePath: string
  mounts: readonly Pick<MountDto, 'rootPath'>[] | null
}): RootCanvasDirectory | null {
  const directory =
    mounts?.[0]?.rootPath ??
    (isAllocateProjectPlaceholderPath(workspacePath, projectId) ? null : workspacePath)
  return directory?.trim() ? (directory as RootCanvasDirectory) : null
}

/** For a caller that can wait for the locations. */
export async function loadRootCanvasDirectory({
  projectId,
  workspacePath,
  listMounts,
}: {
  projectId: string
  workspacePath: string
  listMounts: (projectId: string) => Promise<readonly Pick<MountDto, 'rootPath'>[]>
}): Promise<RootCanvasDirectory | null> {
  return resolveRootCanvasDirectory({
    projectId,
    workspacePath,
    mounts: await listMounts(projectId),
  })
}

/**
 * Where a window that records no directory runs. Such a window is older than the default location
 * of a project with a local folder: it started in that folder.
 */
export function resolveUnrecordedWindowDirectory(
  { projectId, workspacePath }: { projectId: string; workspacePath: string },
  rootDirectory: RootCanvasDirectory | null,
): UnrecordedWindowDirectory | null {
  const directory = isAllocateProjectPlaceholderPath(workspacePath, projectId)
    ? rootDirectory
    : workspacePath
  return directory?.trim() ? (directory as UnrecordedWindowDirectory) : null
}

/**
 * The directory a Space, or the root canvas (`null`), gives its windows, for comparing it with one
 * and recording it. A launch resolves its own with `resolveLaunchLocation`.
 */
export function resolveSpaceDirectory<TRoot extends RootCanvasDirectory | null>(
  space: SpaceDirectoryLike | null,
  rootDirectory: TRoot,
): string | TRoot {
  return space && space.directoryPath.trim().length > 0 ? space.directoryPath : rootDirectory
}
