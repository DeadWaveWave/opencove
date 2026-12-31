import type { DocumentNavigationProps } from './useDocumentNodeNavigation'
import type { FileSystemStat, ReadFileTextResult } from '@shared/contracts/dto'
import type { LabelColor } from '@shared/types/labelColor'
import type { NodeFrame, Point } from '../types'
import type { DocumentNodeMediaKind } from './DocumentNode.media'
import { resolveFileContentDescriptor } from '../../../domain/fileContentType'
import type { DocumentNodeLoadMessages, DocumentNodeUnsupportedKind } from './DocumentNode.shared'

export interface DocumentNodeInteractionOptions {
  normalizeViewport?: boolean
  selectNode?: boolean
  clearSelection?: boolean
  shiftKey?: boolean
}

export interface DocumentNodeProps extends DocumentNavigationProps {
  nodeId: string
  title: string
  uri: string
  mountId: string | null | undefined
  labelColor?: LabelColor | null
  position: Point
  width: number
  height: number
  onClose: () => void
  onResize: (frame: NodeFrame) => void
  onInteractionStart?: (options?: DocumentNodeInteractionOptions) => void
  onOpenLinkedDocument?: (uri: string) => void
}

export interface DocumentNodeFilesystemApi {
  stat: (payload: { uri: string }) => Promise<FileSystemStat>
  readFileBytes?: (payload: { uri: string }) => Promise<{ bytes: Uint8Array }>
  readFileText: (payload: { uri: string }) => Promise<ReadFileTextResult>
}

export type DocumentNodeLoadResult =
  | { kind: 'text'; content: string; stat: FileSystemStat }
  | {
      kind: 'media'
      mediaKind: DocumentNodeMediaKind
      mimeType: string
      bytes: Uint8Array
      stat: FileSystemStat
    }
  | { kind: 'unsupported'; unsupportedKind: DocumentNodeUnsupportedKind; stat: FileSystemStat }

export const DOCUMENT_NODE_MAX_IMAGE_FILE_BYTES = 50 * 1024 * 1024

export const DOCUMENT_NODE_MAX_TEXT_FILE_BYTES = 5 * 1024 * 1024

export function decodeUriPathname(uri: string): string {
  try {
    const parsed = new URL(uri)
    return decodeURIComponent(parsed.pathname ?? '')
  } catch {
    return uri
  }
}

export function isProbablyBinaryText(content: string): boolean {
  const sample = content.slice(0, 4096)
  if (sample.length === 0) {
    return false
  }

  let suspicious = 0
  for (let index = 0; index < sample.length; index += 1) {
    const code = sample.charCodeAt(index)

    // NUL byte is a strong signal.
    if (code === 0) {
      return true
    }

    // Replacement character indicates invalid UTF-8 sequences were decoded.
    if (code === 0xfffd) {
      suspicious += 1
      continue
    }

    // Control chars (except TAB, LF, CR) are suspicious in source/text files.
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      suspicious += 1
      continue
    }
  }

  return suspicious / sample.length > 0.12
}

export async function loadDocumentNodeContent(
  api: DocumentNodeFilesystemApi,
  uri: string,
  messages: DocumentNodeLoadMessages,
): Promise<DocumentNodeLoadResult> {
  const stat = await api.stat({ uri })
  if (stat.kind !== 'file') {
    throw new Error(messages.notAFile)
  }

  const mediaDescriptor = resolveFileContentDescriptor(uri)
  if (mediaDescriptor?.kind === 'binary') {
    return { kind: 'unsupported', unsupportedKind: 'binary', stat }
  }
  if (mediaDescriptor) {
    if (
      mediaDescriptor.kind === 'image' &&
      (stat.sizeBytes ?? 0) > DOCUMENT_NODE_MAX_IMAGE_FILE_BYTES
    ) {
      return { kind: 'unsupported', unsupportedKind: 'imageTooLarge', stat }
    }
    if (!api.readFileBytes) {
      throw new Error(messages.binaryReadUnavailable)
    }

    const { bytes } = await api.readFileBytes({ uri })
    if (mediaDescriptor.kind === 'image' && bytes.byteLength > DOCUMENT_NODE_MAX_IMAGE_FILE_BYTES) {
      return { kind: 'unsupported', unsupportedKind: 'imageTooLarge', stat }
    }
    return {
      kind: 'media',
      mediaKind: mediaDescriptor.kind,
      mimeType: mediaDescriptor.mimeType,
      bytes,
      stat,
    }
  }

  if (typeof stat.sizeBytes === 'number' && Number.isFinite(stat.sizeBytes)) {
    if (stat.sizeBytes > DOCUMENT_NODE_MAX_TEXT_FILE_BYTES) {
      return {
        kind: 'unsupported',
        unsupportedKind: 'tooLarge',
        stat,
      }
    }
  }

  const result = await api.readFileText({ uri })
  if (isProbablyBinaryText(result.content)) {
    return {
      kind: 'unsupported',
      unsupportedKind: 'binary',
      stat,
    }
  }

  return {
    kind: 'text',
    content: result.content,
    stat,
  }
}
