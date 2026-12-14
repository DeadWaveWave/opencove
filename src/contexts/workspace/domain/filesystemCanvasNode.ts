import type {
  PersistedDocumentNodeData,
  PersistedFolderNodeData,
  PersistedWorkspaceNodeKind,
} from '../../../shared/contracts/persistedAppState'
import { assertNever } from '../../../shared/utils/assertNever'
import { fromFileUri } from '../../filesystem/domain'
import { normalizeFileUri, resolveFileUriName } from '../../../shared/utils/fileUriScope'
import { normalizeFolderNodeData } from '../../../shared/utils/folderNodeData'

// Document and folder windows: the Worker and the app write the same persisted shape.

/** The filesystem entry each node kind shows; null for kinds that are not file windows. */
const FILESYSTEM_ENTRY_BY_NODE_KIND = {
  terminal: null,
  task: null,
  agent: null,
  note: null,
  role: null,
  image: null,
  document: 'file',
  folder: 'directory',
  website: null,
  plugin: null,
} as const satisfies Record<PersistedWorkspaceNodeKind, 'file' | 'directory' | null>

type EntryTable = typeof FILESYSTEM_ENTRY_BY_NODE_KIND

/** Node kinds whose window shows a file or a directory. */
export type FilesystemNodeKind = {
  [K in keyof EntryTable]: EntryTable[K] extends null ? never : K
}[keyof EntryTable]

export function isFilesystemNodeKind(kind: unknown): kind is FilesystemNodeKind {
  return (
    typeof kind === 'string' &&
    Object.hasOwn(FILESYSTEM_ENTRY_BY_NODE_KIND, kind) &&
    FILESYSTEM_ENTRY_BY_NODE_KIND[kind as PersistedWorkspaceNodeKind] !== null
  )
}

export function filesystemEntryOf(kind: FilesystemNodeKind): 'file' | 'directory' {
  return FILESYSTEM_ENTRY_BY_NODE_KIND[kind]
}

/** The persisted payload of a new document or folder window. */
export function filesystemNodePayload(input: {
  kind: FilesystemNodeKind
  uri: string
  rootUri?: string
}): PersistedDocumentNodeData | PersistedFolderNodeData | null {
  switch (input.kind) {
    case 'document':
      return documentNodePayload(input.uri)
    case 'folder':
      return folderNodePayload({ uri: input.uri, rootUri: input.rootUri ?? input.uri })
    default:
      return assertNever(input.kind)
  }
}

/** A document window's payload: the file URI as the filesystem layer spells it. */
export function documentNodePayload(uri: string): PersistedDocumentNodeData {
  return { uri }
}

/** A folder window on `uri` that may browse below `rootUri`; new ones show icons, nothing expanded. */
export function folderNodePayload(
  input: Pick<PersistedFolderNodeData, 'uri' | 'rootUri'> & Partial<PersistedFolderNodeData>,
): PersistedFolderNodeData | null {
  return normalizeFolderNodeData({ viewMode: 'icons', expandedDirectoryUris: [], ...input })
}

/**
 * A window on a directory (a folder window). The app opens every new one collapsed and always
 * titles it with its directory's name, so it has no title of its own.
 */
export function isDirectoryWindowKind(kind: unknown): boolean {
  return isFilesystemNodeKind(kind) && filesystemEntryOf(kind) === 'directory'
}

/** The window title the canvas gives a file or folder: its last path segment. */
export function filesystemNodeTitle(uri: string, fallback: string): string {
  return resolveFileUriName(uri, fallback)
}

/** The absolute path a document or folder node points at, for readers that use paths. */
export function filesystemNodePath(payload: unknown): { uri: string; path: string } | null {
  const value =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>).uri
      : null
  const uri = typeof value === 'string' && normalizeFileUri(value) ? value : null
  const path = uri ? fromFileUri(uri) : null
  return uri && path ? { uri, path } : null
}
