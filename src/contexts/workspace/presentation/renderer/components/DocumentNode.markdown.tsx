import { useCallback, useContext, useRef, type JSX } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { DocumentMarkdownRendererContext } from './DocumentNode.markdownRenderer'

const MARKDOWN_EXTENSION_PATTERN = /\.(md|markdown|mdown|mkd)$/i

/**
 * Rendering is synchronous and its cost grows faster than the text: dense markdown of this
 * length takes one to two seconds, and five times as much takes more than ten times as long.
 */
export const MARKDOWN_PREVIEW_MAX_LENGTH = 200_000

/** An empty preview is a blank window that takes no text, and a very long one blocks the app. */
export function canPreviewMarkdownContent(content: string): boolean {
  return content.length <= MARKDOWN_PREVIEW_MAX_LENGTH && content.trim() !== ''
}

export function isMarkdownDocumentUri(uri: string): boolean {
  try {
    return MARKDOWN_EXTENSION_PATTERN.test(new URL(uri).pathname)
  } catch {
    return MARKDOWN_EXTENSION_PATTERN.test(uri)
  }
}

/**
 * Resolve a link relative to the document. Only links that stay on the document's own
 * scheme and host count as files of the same mount; everything else is left to the browser.
 */
export function resolveMarkdownDocumentLink(documentUri: string, href: string): string | null {
  if (!href || href.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) {
    return null
  }
  try {
    const base = new URL(documentUri)
    const resolved = new URL(href, base)
    if (resolved.protocol !== base.protocol || resolved.host !== base.host) {
      return null
    }
    resolved.hash = ''
    resolved.search = ''
    return resolved.pathname === base.pathname ? null : resolved.toString()
  } catch {
    return null
  }
}

/**
 * A document on disk is not vetted content: it can come from a cloned repository or be written by
 * an agent. Loading an image from it would tell a remote server that the file was opened, and
 * could carry data out in the URL, so the preview loads no images and shows their alt text.
 */
export function resolveMarkdownDocumentUrl(url: string, kind: string): string {
  return kind === 'src' ? '' : url
}

export function DocumentNodeMarkdownPreview({
  uri,
  content,
  onOpenLinkedDocument,
}: {
  uri: string
  content: string
  onOpenLinkedDocument?: (uri: string) => void
}): JSX.Element | null {
  const MarkdownRenderer = useContext(DocumentMarkdownRendererContext)
  const { t } = useTranslation()
  // The canvas passes a new callback on every render, also for each step of a window drag.
  // The renderer gets stable ones, so that it parses only when the text changes.
  const onOpenLinkedDocumentRef = useRef(onOpenLinkedDocument)
  onOpenLinkedDocumentRef.current = onOpenLinkedDocument
  const opensLinks = onOpenLinkedDocument !== undefined
  const resolveDocumentLink = useCallback(
    (href: string) => (opensLinks ? resolveMarkdownDocumentLink(uri, href) : null),
    [opensLinks, uri],
  )
  const openLinkedDocument = useCallback((linkedUri: string) => {
    onOpenLinkedDocumentRef.current?.(linkedUri)
  }, [])
  if (!MarkdownRenderer) {
    return null
  }
  return (
    <div
      // `nokey`: React Flow would take Space and the arrow keys, which scroll the text here.
      className="document-node__markdown nodrag nokey"
      data-cove-focus-scope="document-preview"
      data-testid="document-node-markdown-preview"
      role="region"
      aria-label={t('documentNode.markdownPreviewRegion')}
      tabIndex={0}
      onKeyDown={event => {
        if (
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          !event.shiftKey &&
          event.key.toLowerCase() === 'a'
        ) {
          // The browser would select the text of the whole app.
          event.preventDefault()
          window.getSelection()?.selectAllChildren(event.currentTarget)
        }
      }}
      onClick={event => {
        event.stopPropagation()
      }}
    >
      <MarkdownRenderer
        markdown={content}
        resolveDocumentLink={resolveDocumentLink}
        resolveUrl={resolveMarkdownDocumentUrl}
        onOpenDocument={openLinkedDocument}
        showHtmlAsText
      />
    </div>
  )
}
