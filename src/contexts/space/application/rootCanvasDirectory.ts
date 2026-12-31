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

/**
 * `null` while it is not known: the mounts of such a project were not listed yet (`mounts: null`),
 * or it has none. What depends on it then asks, refuses and writes nothing. The rule is the one
 * the launches follow: the default mount for an allocated path, else the project's own path, also
 * in a project whose default mount is another one.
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
  const directory = isAllocateProjectPlaceholderPath(workspacePath, projectId)
    ? mounts?.[0]?.rootPath
    : workspacePath
  return directory?.trim() ? (directory as RootCanvasDirectory) : null
}

/** For a caller that can wait. The mounts are asked for only when the directory depends on them. */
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
    mounts: isAllocateProjectPlaceholderPath(workspacePath, projectId)
      ? await listMounts(projectId)
      : null,
  })
}

/**
 * The directory a Space, or the root canvas (`null`), gives its windows, for comparing it with one
 * and recording it. A launch resolves its own with `resolveSpaceWorkingDirectory`.
 */
export function resolveSpaceDirectory<TRoot extends RootCanvasDirectory | null>(
  space: SpaceDirectoryLike | null,
  rootDirectory: TRoot,
): string | TRoot {
  return space && space.directoryPath.trim().length > 0 ? space.directoryPath : rootDirectory
}
