import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { IpcMainInvokeEvent } from 'electron'
import { assertDesktopSender } from '../../../../app/main/ipc/assertDesktopSender'
import type { FileSystemStat } from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import type { FileSystemPort } from '../../application/ports'
import { statNativePath, type ApprovedWorkspaceStore } from './nativePathAccess'

/** Native preload supplies the path of an explicitly dropped OS file, never a browser name. */
export async function resolveDroppedPath(
  event: IpcMainInvokeEvent,
  payload: unknown,
  approvedWorkspaces: ApprovedWorkspaceStore,
  fileSystem: FileSystemPort,
): Promise<FileSystemStat> {
  assertDesktopSender(event)
  const path = payload && typeof payload === 'object' && 'path' in payload ? payload.path : null
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'A dropped file requires an absolute native path.',
    })
  }
  const uri = pathToFileURL(path).href
  const stat = await statNativePath(fileSystem, { uri })
  if (stat.kind !== 'file' && stat.kind !== 'directory') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Only existing files and directories can be dropped onto the canvas.',
    })
  }
  // Approving the selected file itself must not grant access to sibling files.
  await approvedWorkspaces.registerRoot(path)
  return stat
}
