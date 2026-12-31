import { createContext, type ComponentType } from 'react'

export interface DocumentMarkdownRendererProps {
  markdown: string
  /** Maps a link to the id of a document that can be opened in place, or null. */
  resolveDocumentLink?: (href: string) => string | null
  onOpenDocument?: (id: string) => void
  /** Rewrites a URL before it is used; `kind` is the attribute it is for (`href`, `src`). */
  resolveUrl?: (url: string, kind: string) => string
  /** Shows raw HTML as literal text; without it, HTML is left out. It never becomes markup. */
  showHtmlAsText?: boolean
}

export type DocumentMarkdownRenderer = ComponentType<DocumentMarkdownRendererProps>

/**
 * The component that renders markdown for document windows. The app shell supplies it, so the
 * workspace context does not depend on the context that owns the renderer. Without one,
 * markdown documents open in the editor like any other text file.
 */
export const DocumentMarkdownRendererContext = createContext<DocumentMarkdownRenderer | null>(null)
