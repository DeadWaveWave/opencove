/**
 * A project without a local folder has, as its path, a directory the app allocated for its metadata
 * (`<user data>/projects/<project id>`, `workspace.allocateProjectPlaceholder`): no window runs there.
 */
export function isAllocateProjectPlaceholderPath(
  workspacePath: string,
  workspaceId: string,
): boolean {
  const normalizedPath = workspacePath.trim().replace(/\\/g, '/').replace(/\/+$/, '')
  const normalizedWorkspaceId = workspaceId.trim()
  if (normalizedPath.length === 0 || normalizedWorkspaceId.length === 0) {
    return false
  }

  const segments = normalizedPath.split('/').filter(Boolean)
  if (segments.length < 2) {
    return false
  }

  const last = segments[segments.length - 1]
  const parent = segments[segments.length - 2]
  return last === normalizedWorkspaceId && parent === 'projects'
}
