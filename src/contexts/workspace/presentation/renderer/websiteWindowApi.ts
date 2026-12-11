import type {
  SyncEventPayload,
  WebsiteLiveViewAction,
  WebsiteWindowSessionMode,
} from '@shared/contracts/dto'
import { useWebsiteWindowStore } from './store/useWebsiteWindowStore'
import { noteLiveNavigation, wasLiveNavigationJustRequested } from './utils/websiteLiveNavigation'

/** Release native presentation through the desktop transport, when available. */
export async function deactivateWebsiteWindow(nodeId: string): Promise<void> {
  await window.opencoveApi?.websiteWindow?.deactivate?.({ nodeId })
}

/** Load an address in this client's live page for the node, if it has one. */
export async function navigateWebsiteWindow(nodeId: string, url: string): Promise<void> {
  await window.opencoveApi?.websiteWindow?.navigate?.({ nodeId, url })
}

export async function setWebsiteWindowPinned(nodeId: string, pinned: boolean): Promise<void> {
  await window.opencoveApi?.websiteWindow?.setPinned?.({ nodeId, pinned })
}

export async function setWebsiteWindowSession(
  nodeId: string,
  sessionMode: WebsiteWindowSessionMode,
  profileId: string | null,
): Promise<void> {
  await window.opencoveApi?.websiteWindow?.setSession?.({ nodeId, sessionMode, profileId })
}

/** Reload, go back, go forward or stop this client's live page, as the toolbar buttons do. */
async function controlWebsiteWindow(
  nodeId: string,
  action: Exclude<WebsiteLiveViewAction, 'navigate'>,
): Promise<void> {
  const api = window.opencoveApi?.websiteWindow
  const payload = { nodeId }
  if (action === 'reload') {
    await api?.reload?.(payload)
  } else if (action === 'back') {
    await api?.goBack?.(payload)
  } else if (action === 'forward') {
    await api?.goForward?.(payload)
  } else {
    await api?.stop?.(payload)
  }
}

async function actOnLivePage(
  event: Extract<SyncEventPayload, { type: 'website.liveView' }>,
  liveUrl: string | null,
): Promise<void> {
  if (event.action !== 'navigate') {
    await controlWebsiteWindow(event.nodeId, event.action)
    return
  }
  // Like pressing Enter in the address bar: the page loads the address even when it already
  // shows it (it may show an error). A load this window already asked for is not sent twice.
  const url = event.url?.trim() ?? ''
  if (url.length === 0 || wasLiveNavigationJustRequested(event.nodeId, url)) {
    return
  }
  noteLiveNavigation(event.nodeId, url, 'intent')
  // The desktop page ignores a navigation to the address it already holds; load it again.
  if (liveUrl?.trim() === url) {
    await controlWebsiteWindow(event.nodeId, 'reload')
    return
  }
  await navigateWebsiteWindow(event.nodeId, url)
}

/**
 * Applies a Worker's website live-view intent to this window's own live page and tells the
 * Worker what it did (website.liveView.ack). Only a window that holds a live page for the node
 * acts; navigation loads the address even when the saved address did not change, because the
 * page may show something else (an error page, a redirect target, a page not loaded yet).
 */
export function applyWebsiteLiveViewIntent(
  event: Extract<SyncEventPayload, { type: 'website.liveView' }>,
): void {
  const runtime = useWebsiteWindowStore.getState().runtimeByNodeId[event.nodeId]
  const live = runtime !== undefined && runtime.lifecycle !== 'cold'
  const ack = (payload: { applied: boolean; error?: string }) =>
    window.opencoveApi?.controlSurface
      ?.invoke?.({
        kind: 'command',
        id: 'website.liveView.ack',
        payload: { requestId: event.requestId, ...payload },
      })
      .catch(() => undefined)
  if (!live) {
    void ack({ applied: false })
    return
  }
  void actOnLivePage(event, runtime.url).then(
    () => ack({ applied: true }),
    (error: unknown) =>
      ack({
        applied: true,
        error: (error instanceof Error && error.message.trim()) || 'The page did not respond.',
      }),
  )
}
