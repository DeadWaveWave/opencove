import type { Node } from '@xyflow/react'
import type { NodeWorkerBinding } from '@shared/types/nodeWorkerBinding'
import {
  documentNodePayload,
  filesystemNodeTitle,
  folderNodePayload,
} from '../../../../../domain/filesystemCanvasNode'
import type { DocumentNodeData, FolderNodeData, Point, TerminalNodeData } from '../../../types'
import { EMPTY_NODE_KIND_DATA } from './useNodesStore.nodeData'
import { assertNever } from '@shared/utils/assertNever'

export type FilesystemNodePayload =
  | { kind: 'document'; document: DocumentNodeData }
  | { kind: 'folder'; folder: FolderNodeData }

/** The per-kind parts of a document or folder window; null for an invalid folder. */
export function filesystemNodeParts(payload: FilesystemNodePayload): {
  type: 'documentNode' | 'folderNode'
  uri: string
  document: DocumentNodeData | null
  folder: FolderNodeData | null
} | null {
  const { kind } = payload
  switch (kind) {
    case 'document':
      return {
        type: 'documentNode',
        uri: payload.document.uri,
        document: documentNodePayload(payload.document.uri),
        folder: null,
      }
    case 'folder': {
      const folder = folderNodePayload(payload.folder)
      return folder ? { type: 'folderNode', uri: payload.folder.uri, document: null, folder } : null
    }
    default:
      return assertNever(kind)
  }
}

/**
 * The canvas node for a document or folder window; the Worker's `node.create document|folder`
 * writes the same persisted fields through the shared domain helpers.
 */
export function buildFilesystemCanvasNode(options: {
  id: string
  payload: FilesystemNodePayload
  position: Point
  size: { width: number; height: number }
  workerBinding: NodeWorkerBinding | undefined
  fallbackTitle: string
}): Node<TerminalNodeData> | null {
  const parts = filesystemNodeParts(options.payload)
  if (!parts) {
    return null
  }
  return {
    id: options.id,
    type: parts.type,
    position: options.position,
    data: {
      sessionId: '',
      title: filesystemNodeTitle(parts.uri, options.fallbackTitle),
      titlePinnedByUser: false,
      ...options.size,
      kind: options.payload.kind,
      workerBinding: options.workerBinding,
      status: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback: null,
      ...EMPTY_NODE_KIND_DATA,
      document: parts.document,
      folder: parts.folder,
    },
    draggable: true,
    selectable: false,
  }
}
