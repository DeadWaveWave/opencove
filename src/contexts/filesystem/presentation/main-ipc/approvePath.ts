import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, parse, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  dialog,
  type BrowserWindow,
  type IpcMainInvokeEvent,
  type MessageBoxOptions,
  type MessageBoxReturnValue,
} from 'electron'
import type { ApprovePathResult } from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import type { FileSystemPort } from '../../application/ports'
import { statNativePath, type ApprovedWorkspaceStore } from './nativePathAccess'
import { assertDesktopSender } from '../../../../app/main/ipc/assertDesktopSender'
import { normalizeStatPayload } from './validate'

type ConsentChoice = 'path' | 'folder' | 'cancel'

/** A file's folder is offered unless approving it would expose the filesystem root or home. */
function consentFolder(path: string): string | null {
  const folder = dirname(path)
  return folder === parse(folder).root || resolve(folder) === resolve(homedir()) ? null : folder
}

/** Only a main-owned native decision can extend filesystem authority. */
export async function approvePath(
  event: IpcMainInvokeEvent,
  payload: unknown,
  approvedWorkspaces: ApprovedWorkspaceStore,
  deps: {
    fileSystem: FileSystemPort
    readLanguage: () => Promise<string>
    showMessageBox?: (
      owner: BrowserWindow,
      options: MessageBoxOptions,
    ) => Promise<MessageBoxReturnValue>
  },
): Promise<ApprovePathResult> {
  const owner = assertDesktopSender(event)
  const normalized = normalizeStatPayload(payload)
  let path: string
  try {
    const url = new URL(normalized.uri)
    if (url.hostname && url.hostname !== 'localhost') {
      throw new Error('Non-local URI')
    }
    path = fileURLToPath(url)
    if (!isAbsolute(path) || path.includes('\0') || url.search || url.hash) {
      throw new Error('Invalid local path')
    }
  } catch {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Path consent requires an absolute local file URI.',
    })
  }
  const approved = await approvedWorkspaces.isPathApproved(path)
  const stat = await statNativePath(deps.fileSystem, normalized)
  if (stat.kind !== 'file' && stat.kind !== 'directory') {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Only files and directories can be approved.',
    })
  }
  if (approved) {
    return { status: 'approved', stat }
  }

  const directory = stat.kind === 'directory'
  const folder = directory ? null : consentFolder(path)
  // Index-aligned with the dialog buttons; the last entry is always the cancel button.
  const choices: ConsentChoice[] =
    directory || !folder ? ['path', 'cancel'] : ['path', 'folder', 'cancel']
  const stub = process.env.NODE_ENV === 'test' ? process.env.OPENCOVE_TEST_PATH_CONSENT : undefined
  let choice: ConsentChoice
  if (stub === 'file' || stub === 'folder' || stub === 'cancel') {
    choice =
      stub === 'cancel'
        ? 'cancel'
        : stub === 'file' || directory
          ? 'path'
          : folder
            ? 'folder'
            : 'cancel'
  } else {
    const chinese = (await deps.readLanguage()) === 'zh-CN'
    const label = (value: ConsentChoice): string =>
      value === 'cancel'
        ? chinese
          ? '取消'
          : 'Cancel'
        : value === 'folder'
          ? chinese
            ? `允许访问文件夹“${basename(folder!)}”`
            : `Allow access to folder “${basename(folder!)}”`
          : directory
            ? chinese
              ? '允许访问此文件夹并打开'
              : 'Allow access to this folder and open'
            : chinese
              ? '打开此文件'
              : 'Open this file'
    const result = await (
      deps.showMessageBox ?? ((parent, options) => dialog.showMessageBox(parent, options))
    )(owner, {
      type: 'question',
      title: 'OpenCove',
      message: directory
        ? chinese
          ? '允许 OpenCove 打开这个文件夹？'
          : 'Allow OpenCove to open this folder?'
        : chinese
          ? '允许 OpenCove 打开这个文件？'
          : 'Allow OpenCove to open this file?',
      // The folder button grants more than the file, so the dialog names the folder it grants.
      detail: folder ? `${path}\n\n${chinese ? '所在文件夹' : 'Folder'}: ${folder}` : path,
      buttons: choices.map(label),
      defaultId: 0,
      cancelId: choices.length - 1,
      noLink: true,
    })
    choice = choices[result.response] ?? 'cancel'
  }
  if (choice === 'cancel') {
    return { status: 'cancelled' }
  }
  await approvedWorkspaces.registerRoot(choice === 'folder' ? folder! : path)
  return { status: 'approved', stat }
}
