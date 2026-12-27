import type { WorkspacePathOpener, WorkspacePathOpenerId } from '../../../../shared/contracts/dto'

/** The built-in "Open in" targets of this computer (file manager, editors, terminals). */
export interface WorkspacePathOpenerPort {
  listAvailable: () => Promise<WorkspacePathOpener[]>
  open: (path: string, openerId: WorkspacePathOpenerId) => Promise<void>
}
