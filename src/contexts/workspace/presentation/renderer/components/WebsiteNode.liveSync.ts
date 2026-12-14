import { useCallback, useEffect, useRef } from 'react'
import type { WebsiteWindowSessionMode } from '@shared/contracts/dto'
import {
  resolveWebsiteUrlSync,
  type WebsiteUrlObservation,
  type WebsiteUrlSyncAction,
} from './WebsiteNode.urlSync'
import {
  noteLiveNavigation,
  observeLiveNavigationLoad,
  readLiveNavigationUrl,
  settleLiveNavigation,
} from '../utils/websiteLiveNavigation'
import {
  navigateWebsiteWindow,
  setWebsiteWindowPinned,
  setWebsiteWindowSession,
} from '../websiteWindowApi'

function sessionKey(sessionMode: WebsiteWindowSessionMode, profileId: string | null): string {
  return sessionMode === 'profile' ? `profile:${profileId ?? ''}` : sessionMode
}

/**
 * One observation of the document and the live page: what to do, with the pending-navigation
 * bookkeeping. A finished request stays known until the document followed it (this window
 * commits where the load ended, or the document already names the requested address); forgetting
 * it earlier made the document change of the same request look like a new one, a second load.
 */
export function stepWebsiteLiveSync(
  nodeId: string,
  previous: WebsiteUrlObservation | null,
  current: WebsiteUrlObservation,
  isLoading: boolean,
): WebsiteUrlSyncAction {
  const requestedUrl = readLiveNavigationUrl(nodeId)
  const finished = observeLiveNavigationLoad(nodeId, isLoading)
  const action = resolveWebsiteUrlSync({
    previous,
    current,
    requestedUrl,
    pendingNavigationFinished: finished,
  })
  if (
    finished &&
    (action.kind === 'commit-document' || current.documentUrl.trim() === requestedUrl?.trim())
  ) {
    settleLiveNavigation(nodeId)
  }
  return action
}

/**
 * Keeps this client's live page and the node document in step in both directions: document
 * changes made outside the view (CLI, another client) reach the page, and in-page navigation
 * reaches the document. Callers that drive the page themselves report what they asked for, so a
 * document change they caused is not sent to the page a second time; once a requested load ends,
 * the document follows the page wherever it ended (a redirect included).
 */
export function useWebsiteNodeLiveSync({
  nodeId,
  url,
  liveUrl,
  isLoading,
  pinned,
  sessionMode,
  profileId,
  onUrlCommit,
}: {
  nodeId: string
  url: string
  liveUrl: string | null
  isLoading: boolean
  pinned: boolean
  sessionMode: WebsiteWindowSessionMode
  profileId: string | null
  onUrlCommit: (nextUrl: string) => void
}): {
  noteRequestedUrl: (nextUrl: string) => void
  noteAppliedPinned: (nextPinned: boolean) => void
  noteAppliedSession: (nextMode: WebsiteWindowSessionMode, nextProfileId: string | null) => void
} {
  const observationRef = useRef<WebsiteUrlObservation | null>(null)

  useEffect(() => {
    const current = { documentUrl: url, liveUrl: liveUrl ?? '' }
    const action = stepWebsiteLiveSync(nodeId, observationRef.current, current, isLoading)
    observationRef.current = current

    if (action.kind === 'commit-document') {
      onUrlCommit(action.url)
      return
    }
    if (action.kind === 'navigate-view') {
      noteLiveNavigation(nodeId, action.url)
      void navigateWebsiteWindow(nodeId, action.url).catch(() => undefined)
    }
  }, [isLoading, liveUrl, nodeId, onUrlCommit, url])

  const appliedPinnedRef = useRef(pinned)
  useEffect(() => {
    if (appliedPinnedRef.current === pinned) {
      return
    }
    appliedPinnedRef.current = pinned
    void setWebsiteWindowPinned(nodeId, pinned).catch(() => undefined)
  }, [nodeId, pinned])

  const appliedSessionRef = useRef(sessionKey(sessionMode, profileId))
  useEffect(() => {
    const key = sessionKey(sessionMode, profileId)
    if (appliedSessionRef.current === key) {
      return
    }
    appliedSessionRef.current = key
    void setWebsiteWindowSession(nodeId, sessionMode, profileId).catch(() => undefined)
  }, [nodeId, profileId, sessionMode])

  const noteRequestedUrl = useCallback(
    (nextUrl: string) => {
      noteLiveNavigation(nodeId, nextUrl)
    },
    [nodeId],
  )
  const noteAppliedPinned = useCallback((nextPinned: boolean) => {
    appliedPinnedRef.current = nextPinned
  }, [])
  const noteAppliedSession = useCallback(
    (nextMode: WebsiteWindowSessionMode, nextProfileId: string | null) => {
      appliedSessionRef.current = sessionKey(nextMode, nextProfileId)
    },
    [],
  )

  return { noteRequestedUrl, noteAppliedPinned, noteAppliedSession }
}
