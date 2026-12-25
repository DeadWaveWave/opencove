import { useEffect, useMemo } from 'react'
import { create } from 'zustand'

export interface DocumentPreview {
  /** How a text file begins. */
  start: string
  /** How many lines the whole file has. */
  lineCount: number
  /** What an image or a video file shows: an object URL the window owns and revokes. */
  picture: { kind: 'image' | 'video'; url: string } | null
}

/**
 * What each open document shows, by node id, for the card that stands for its window. The
 * document window owns the content and publishes what it loaded or saved, so typing never notifies
 * the canvas. Runtime only: never persisted or synced. An entry leaves with its window.
 */
interface DocumentPreviewState {
  previewByNodeId: Readonly<Record<string, DocumentPreview>>
  setPreview: (nodeId: string, preview: DocumentPreview) => void
}

const PREVIEW_CHARS = 2400
const NO_PREVIEW: DocumentPreview = { start: '', lineCount: 0, picture: null }

export const useDocumentPreviewStore = create<DocumentPreviewState>(set => ({
  previewByNodeId: {},
  setPreview: (nodeId, preview) =>
    set(state => {
      const current = state.previewByNodeId[nodeId] ?? NO_PREVIEW
      if (
        current.start === preview.start &&
        current.lineCount === preview.lineCount &&
        current.picture?.url === preview.picture?.url
      ) {
        return state
      }
      const { [nodeId]: _previous, ...rest } = state.previewByNodeId
      return {
        previewByNodeId: preview.start || preview.picture ? { ...rest, [nodeId]: preview } : rest,
      }
    }),
}))

/** A line feed closes a line, so the last one of a file does not begin another. */
function countLines(content: string): number {
  let count = content === '' || content.endsWith('\n') ? 0 : 1
  for (let at = content.indexOf('\n'); at >= 0; at = content.indexOf('\n', at + 1)) {
    count += 1
  }
  return count
}

/** Publishes what the file a document window shows looks like while the window is mounted. */
export function usePublishDocumentPreview(
  nodeId: string,
  savedContent: string,
  picture: DocumentPreview['picture'],
): void {
  const setPreview = useDocumentPreviewStore(state => state.setPreview)
  const start = savedContent.slice(0, PREVIEW_CHARS)
  const lineCount = useMemo(() => countLines(savedContent), [savedContent])
  useEffect(() => {
    setPreview(nodeId, { start, lineCount, picture })
  }, [lineCount, nodeId, picture, setPreview, start])
  useEffect(() => () => setPreview(nodeId, NO_PREVIEW), [nodeId, setPreview])
}

export function useDocumentPreview(nodeId: string): DocumentPreview {
  return useDocumentPreviewStore(state => state.previewByNodeId[nodeId] ?? NO_PREVIEW)
}
