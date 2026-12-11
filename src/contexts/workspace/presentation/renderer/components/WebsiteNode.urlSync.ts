export interface WebsiteUrlObservation {
  /** The node document's URL: the durable truth every client shares. */
  documentUrl: string
  /** The URL this client's live page last reported; empty while it has reported none. */
  liveUrl: string
}

export type WebsiteUrlSyncAction =
  | { kind: 'none' }
  | { kind: 'navigate-view'; url: string }
  | { kind: 'commit-document'; url: string }

/**
 * Decides who wins when a website node's document URL and its live page disagree.
 *
 * - A document URL that changed since the last observation is an explicit navigation request
 *   (address bar, CLI, another client), so the live page follows it; it wins over a live URL
 *   that changed at the same time, because the request is the newer intent.
 * - `requestedUrl` is the URL this client already asked the live page to load; a document that
 *   reaches it needs no second request.
 * - `pendingNavigationFinished`: a navigation this client requested has finished loading. The
 *   page is where the load ended (a redirect, for example), so the document follows it even when
 *   the live URL value did not change between two observations.
 * - Otherwise a live URL that changed on its own is in-page navigation, so the document follows.
 * - The first observation treats the document as the truth.
 */
export function resolveWebsiteUrlSync(input: {
  previous: WebsiteUrlObservation | null
  current: WebsiteUrlObservation
  requestedUrl: string | null
  pendingNavigationFinished?: boolean
}): WebsiteUrlSyncAction {
  const documentUrl = input.current.documentUrl.trim()
  const liveUrl = input.current.liveUrl.trim()
  if (documentUrl.length === 0 || liveUrl.length === 0 || documentUrl === liveUrl) {
    return { kind: 'none' }
  }

  const previous = input.previous
  const documentChanged = previous === null || previous.documentUrl.trim() !== documentUrl
  if (documentChanged && input.requestedUrl?.trim() !== documentUrl) {
    return { kind: 'navigate-view', url: documentUrl }
  }
  if (input.pendingNavigationFinished === true) {
    return { kind: 'commit-document', url: liveUrl }
  }
  if (documentChanged) {
    return { kind: 'none' }
  }

  const liveChanged = previous.liveUrl.trim() !== liveUrl
  return liveChanged ? { kind: 'commit-document', url: liveUrl } : { kind: 'none' }
}
