/**
 * Navigations this window asked a website node's live page to perform, shared by the paths that
 * drive the page (the node's address bar and document sync, and Worker live-view intents), so
 * one request is never sent twice and the document can follow where the load really ended.
 */
/** `view`: the node's own address bar or document sync; `intent`: a Worker live-view intent. */
export type LiveNavigationSource = 'view' | 'intent'

interface PendingLiveNavigation {
  url: string
  requestedAt: number
  source: LiveNavigationSource
  sawLoading: boolean
  /** The load ended; kept until the document followed it. */
  finished: boolean
}

/** A navigation that never reports a load is forgotten after this long. */
const PENDING_TTL_MS = 15_000

const pendingByNodeId = new Map<string, PendingLiveNavigation>()

function readPending(nodeId: string, now: number): PendingLiveNavigation | null {
  const pending = pendingByNodeId.get(nodeId) ?? null
  if (pending && now - pending.requestedAt > PENDING_TTL_MS) {
    pendingByNodeId.delete(nodeId)
    return null
  }
  return pending
}

export function noteLiveNavigation(
  nodeId: string,
  url: string,
  source: LiveNavigationSource = 'view',
  now = Date.now(),
): void {
  pendingByNodeId.set(nodeId, {
    url: url.trim(),
    requestedAt: now,
    source,
    sawLoading: false,
    finished: false,
  })
}

/** The address this window last asked the live page to load, until the document followed it. */
export function readLiveNavigationUrl(nodeId: string, now = Date.now()): string | null {
  return readPending(nodeId, now)?.url ?? null
}

/**
 * True when the node's view asked the live page to load `url` within `withinMs`: the document
 * sync and a Worker intent for the same change arrive close together and must not load it twice.
 * An earlier intent never suppresses a later one: each `website navigate` loads the address.
 */
export function wasLiveNavigationJustRequested(
  nodeId: string,
  url: string,
  withinMs = 2_000,
  now = Date.now(),
): boolean {
  const pending = readPending(nodeId, now)
  return (
    pending !== null &&
    pending.source === 'view' &&
    pending.url === url.trim() &&
    now - pending.requestedAt <= withinMs
  )
}

/**
 * Feeds the live page's loading flag. Returns true once a pending navigation started loading and
 * then stopped (the page has settled wherever the load, or a redirect, ended), and keeps returning
 * true until settleLiveNavigation: the document change the same request caused can arrive after
 * the load finished, and it must still be recognised as already loaded, never loaded again.
 */
export function observeLiveNavigationLoad(
  nodeId: string,
  isLoading: boolean,
  now = Date.now(),
): boolean {
  const pending = readPending(nodeId, now)
  if (!pending) {
    return false
  }
  if (pending.finished) {
    return true
  }
  if (isLoading) {
    pending.sawLoading = true
    return false
  }
  if (!pending.sawLoading) {
    return false
  }
  pending.finished = true
  return true
}

/** Forgets a finished navigation once the document has followed it. */
export function settleLiveNavigation(nodeId: string): void {
  if (pendingByNodeId.get(nodeId)?.finished) {
    pendingByNodeId.delete(nodeId)
  }
}

/** @internal */
export function resetLiveNavigationsForTests(): void {
  pendingByNodeId.clear()
}
