import type { DocumentNodeMediaKind } from './DocumentNode.media'

export interface DocumentNodeLoadMessages {
  notAFile: string
  binaryReadUnavailable: string
}

export type DocumentNodeUnsupportedKind = 'binary' | 'tooLarge' | 'imageTooLarge'

export interface LoadedDocumentMediaSource {
  kind: DocumentNodeMediaKind
  mimeType: string
  url: string
}

/** What stands for an image or a video file on its card; sound has nothing to look at. */
export function resolveDocumentPicture(
  media: LoadedDocumentMediaSource | null,
): { kind: 'image' | 'video'; url: string } | null {
  return media && media.kind !== 'audio' ? { kind: media.kind, url: media.url } : null
}
