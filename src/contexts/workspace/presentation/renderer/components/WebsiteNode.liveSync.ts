import { useCallback, useEffect, useRef } from 'react'
import type { WebsiteWindowSessionMode } from '@shared/contracts/dto'
import { resolveWebsiteUrlSync, type WebsiteUrlObservation } from './WebsiteNode.urlSync'
import {
  noteLiveNavigation,
  observeLiveNavigationLoad,
  readLiveNavigationUrl,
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
    const previous = observationRef.current
    const current = { documentUrl: url, liveUrl: liveUrl ?? '' }
    const requestedUrl = readLiveNavigationUrl(nodeId)
    const action = resolveWebsiteUrlSync({
      previous,
      current,
      requestedUrl,
      pendingNavigationFinished: observeLiveNavigationLoad(nodeId, isLoading),
    })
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
