export interface SpaceDirectoryLike {
  directoryPath: string
}

/**
 * For launches and recovery, which resolve the mount of a project next. What compares a window's
 * directory or records an expected one uses `resolveSpaceDirectory` (`rootCanvasDirectory.ts`):
 * `workspacePath` is no directory a window runs in when the project has no local folder.
 */
export function resolveSpaceWorkingDirectory(
  space: SpaceDirectoryLike | null,
  workspacePath: string,
): string {
  return space && space.directoryPath.trim().length > 0 ? space.directoryPath : workspacePath
}
