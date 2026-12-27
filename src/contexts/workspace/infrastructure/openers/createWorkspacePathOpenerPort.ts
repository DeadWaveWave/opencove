import type { WorkspacePathOpenerPort } from '../../application/pathOpeners/WorkspacePathOpenerPort'
import { listAvailableWorkspacePathOpeners, openWorkspacePath } from './workspacePathOpeners'

export function createWorkspacePathOpenerPort(): WorkspacePathOpenerPort {
  return {
    listAvailable: async () => await listAvailableWorkspacePathOpeners(),
    open: async (path, openerId) => await openWorkspacePath(path, openerId),
  }
}
