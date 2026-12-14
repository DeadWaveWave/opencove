import { useCallback, useContext, type JSX } from 'react'
import { DocumentMarkdownRendererContext } from './DocumentNode.markdownRenderer'

const MARKDOWN_EXTENSION_PATTERN = /\.(md|markdown|mdown|mkd)$/i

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
  const resolveDocumentLink = useCallback(
    (href: string) => (onOpenLinkedDocument ? resolveMarkdownDocumentLink(uri, href) : null),
    [onOpenLinkedDocument, uri],
  )
  if (!MarkdownRenderer) {
    return null
  }
  return (
    <div
      className="document-node__markdown nodrag"
      data-testid="document-node-markdown-preview"
      onClick={event => {
        event.stopPropagation()
      }}
    >
      <MarkdownRenderer
        markdown={content}
        resolveDocumentLink={resolveDocumentLink}
        onOpenDocument={onOpenLinkedDocument}
      />
    </div>
  )
}
