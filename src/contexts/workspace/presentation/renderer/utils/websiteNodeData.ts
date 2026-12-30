import type { BrowserMode, WebsiteWindowSessionMode } from '@shared/contracts/dto'
import { normalizeNodeFrame } from '@shared/sync/durableFields'
import type { WebsiteNodeData } from '../types'

export function resolveDefaultBrowserMode(): BrowserMode {
  return typeof window !== 'undefined' &&
    typeof window.opencoveApi?.websiteWindow?.activate === 'function'
    ? 'native'
    : 'iframe'
}

export function createWebsiteNodeData(
  input: Partial<WebsiteNodeData> & { url?: string },
): WebsiteNodeData {
  const profileId =
    typeof input.profileId === 'string' && input.profileId.trim().length > 0
      ? input.profileId.trim()
      : null
  const sessionMode: WebsiteWindowSessionMode =
    input.sessionMode === 'incognito' || input.sessionMode === 'profile'
      ? input.sessionMode
      : 'shared'
  const effectiveSessionMode = sessionMode === 'profile' && !profileId ? 'shared' : sessionMode

  return {
    url: typeof input.url === 'string' ? input.url.trim() : '',
    pinned: input.pinned === true,
    sessionMode: effectiveSessionMode,
    profileId: effectiveSessionMode === 'profile' ? profileId : null,
    browserMode:
      input.browserMode === 'iframe'
        ? 'iframe'
        : (input.browserMode ?? resolveDefaultBrowserMode()),
    isFullscreen: input.isFullscreen === true,
    previousFrame: normalizeNodeFrame(input.previousFrame),
  }
}
