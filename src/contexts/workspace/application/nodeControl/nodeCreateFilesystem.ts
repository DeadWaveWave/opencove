import type { FileSystemStat } from '../../../../shared/contracts/dto'
import { createAppError, toAppErrorDescriptor } from '../../../../shared/errors/appError'
import { isFileUriWithinRoot } from '../../../../shared/utils/fileUriScope'
import { shellWord } from '../../../../shared/utils/shellWord'
import {
  nodeWorkerBindingForMount,
  type NodeWorkerBinding,
} from '../../../../shared/types/nodeWorkerBinding'
import { fromFileUri, toFileUri } from '../../../filesystem/domain'
import {
  filesystemEntryOf,
  isDirectoryWindowKind,
  type FilesystemNodeKind,
} from '../../domain/filesystemCanvasNode'
import type { ResolvedNodeCreationTarget } from './nodeCreationTarget'
import type { FilesystemCreateData } from './nodeDataFactory'

export type StatFilesystemEntry = (input: {
  uri: string
  mountId: string | null
}) => Promise<FileSystemStat>

/** The kind to suggest when the entry turns out to be the other kind of entry. */
const OTHER_KIND: Record<FilesystemNodeKind, FilesystemNodeKind> = {
  document: 'folder',
  folder: 'document',
}

function parentPath(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut > 0 ? path.slice(0, cut) : path.slice(0, cut + 1) || path
}

/**
 * A folder window has no title of its own: the app renames it to its folder's name whenever it
 * loads, and a person cannot rename it. A title that would not stay is refused, not dropped.
 */
export function assertNoFolderTitle(kind: string, title: unknown) {
  if (isDirectoryWindowKind(kind) && typeof title === 'string' && title.trim()) {
    throw createAppError('common.invalid_input', {
      debugMessage:
        "A folder window always shows its folder's name, as in the app, so it takes no title. Nothing was changed.",
      details: { reason: 'folder_title' },
    })
  }
}

/**
 * The same binding the canvas gives a window it opens from a Space's explorer: the Space's
 * Worker mount when the Space is bound to one, else this Worker's own filesystem.
 */
function filesystemNodeBinding(target: ResolvedNodeCreationTarget): NodeWorkerBinding {
  return nodeWorkerBindingForMount(
    target.space?.targetMountId && target.mount ? target.mount : null,
  )
}

/**
 * Check the entry with the filesystem's own approval (`filesystem.stat`), then return the data
 * the node stores. A folder window may browse up to the Space's folder when it lies inside it.
 */
export async function resolveFilesystemCreateData(options: {
  target: ResolvedNodeCreationTarget
  data: FilesystemCreateData
  stat: StatFilesystemEntry | undefined
}): Promise<{ data: FilesystemCreateData; workerBinding: NodeWorkerBinding }> {
  const { data, target } = options
  if (!options.stat) {
    throw createAppError('common.unavailable', {
      debugMessage: 'This Worker cannot read files for canvas windows.',
    })
  }
  const workerBinding = filesystemNodeBinding(target)
  let entry: FileSystemStat
  try {
    entry = await options.stat({ uri: data.uri, mountId: workerBinding.mountId })
  } catch (error) {
    throw describeStatFailure(error, data, target.workspace.id, workerBinding.mountId)
  }
  const expected = filesystemEntryOf(data.kind)
  if (entry.kind !== expected) {
    const other = OTHER_KIND[data.kind]
    throw createAppError('common.invalid_input', {
      debugMessage: `${data.path} is ${entry.kind === 'directory' ? 'a directory' : entry.kind === 'file' ? 'a file' : 'neither a file nor a directory'}, not a ${expected}. Nothing was changed.`,
      details: {
        reason: 'filesystem_entry_kind',
        path: data.path,
        ...(entry.kind === 'unknown'
          ? {}
          : { next: [`opencove node create ${other} ${shellWord(data.path)}`] }),
      },
    })
  }
  // The node keeps the entry as its mount spells it, so the canvas finds this window again when the
  // same file is opened in the app.
  const { uri } = entry
  const spelled: FilesystemCreateData =
    uri === data.uri ? data : { ...data, uri, path: fromFileUri(uri) ?? data.path }
  const checked = { data: spelled, workerBinding }
  if (data.kind !== 'folder') {
    return checked
  }
  const spaceRoot = toFileUri(target.workingDirectory)
  return {
    data: { ...spelled, rootUri: isFileUriWithinRoot(spaceRoot, uri) ? spaceRoot : uri },
    workerBinding,
  }
}

function describeStatFailure(
  error: unknown,
  data: FilesystemCreateData,
  projectId: string,
  mountId: string | null,
) {
  const descriptor = toAppErrorDescriptor(error, 'filesystem.stat_failed')
  if (descriptor.code === 'common.approved_path_required') {
    return createAppError('common.approved_path_required', {
      debugMessage: `${data.path} is outside the folders this project may read. A person approves folders in OpenCove. Nothing was changed.`,
      details: {
        reason: 'outside_approved_roots',
        path: data.path,
        next: [`opencove mount list --project ${projectId} --fields rootUri`],
      },
    })
  }
  if (descriptor.code === 'filesystem.stat_failed' && descriptor.params?.reason === 'not_found') {
    return createAppError('common.invalid_input', {
      debugMessage: `No file or directory exists at ${data.path}. Nothing was changed.`,
      details: {
        reason: 'path_not_found',
        path: data.path,
        // A mount-bound Space's files live in that mount's filesystem, not this Worker's.
        next: [
          `opencove fs ls --uri ${shellWord(toFileUri(parentPath(data.path)))}${mountId ? ` --mount ${mountId}` : ''}`,
        ],
      },
    })
  }
  return createAppError(descriptor)
}
