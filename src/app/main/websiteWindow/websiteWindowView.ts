import type {
  DownloadItem,
  PermissionRequest,
  Session,
  WebContents,
  WebContentsView,
} from 'electron'
import type {
  BrowserProfileScopeInput,
  WebsiteWindowSessionMode,
} from '../../../shared/contracts/dto'
import { resolveWebsiteSession, resolveWebsiteSessionPartition } from './websiteWindowSessions'

const WEBSITE_VIEW_BORDER_RADIUS = 13
const WEBSITE_VIEW_BACKGROUND = '#00000000'
const WEBSITE_VIEW_MIN_CANVAS_ZOOM = 0.1
const WEBSITE_VIEW_MAX_CANVAS_ZOOM = 2

export function normalizeWebsiteCanvasZoom(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 1
  }

  return Math.max(WEBSITE_VIEW_MIN_CANVAS_ZOOM, Math.min(WEBSITE_VIEW_MAX_CANVAS_ZOOM, value))
}

export function resolveWebsiteViewBorderRadius(canvasZoom: unknown): number {
  const zoom = normalizeWebsiteCanvasZoom(canvasZoom)
  return Math.round(WEBSITE_VIEW_BORDER_RADIUS * zoom)
}

export function resolveWebsiteViewPartition({
  sessionMode,
  profileId,
}: {
  sessionMode: WebsiteWindowSessionMode
  profileId: string | null
}): { partition: string; session: Session } {
  const partition = resolveWebsiteSessionPartition({ sessionMode, profileId })
  return { partition, session: resolveWebsiteSession({ sessionMode, profileId }) }
}

/** A frame of a page looks at its permission. */
export interface WebsitePermissionCheck {
  /** Null when no page asks, for example for a service worker. */
  contents: WebContents | null
  scope: BrowserProfileScopeInput
  permission: string
  mediaType?: string
  /** The origin of the frame itself, empty when it is opaque. */
  requestingOrigin: string
}

/** A frame of a page wants to use a permission. */
export interface WebsitePermissionRequest {
  contents: WebContents
  scope: BrowserProfileScopeInput
  permission: string
  mediaTypes?: readonly string[]
  /** The origin of the frame itself, opaque ("null") or empty when it has none of its own. */
  requestingOrigin: string
  /** The address of that frame. It can name a site and still not have the origin of that site. */
  requestingUrl: string
  callback: (granted: boolean) => void
}

/**
 * Whose request it is. Electron tells the address of the frame only, and that is not enough: a
 * sandboxed page has the address of its site but no origin, and a frame that is still empty has no
 * address but the origin of the frame that made it. Empty when it is not clear.
 */
function resolveRequestingOrigin(
  contents: WebContents,
  permission: string,
  { requestingUrl, isMainFrame }: PermissionRequest,
): string {
  const origins = new Set(
    contents.mainFrame.framesInSubtree
      .filter(frame => frame.url === requestingUrl && (frame.parent === null) === isMainFrame)
      .map(frame => frame.origin),
  )
  if (permission === 'openExternal' && (origins.size === 0 || requestingUrl === '')) {
    // The frame can be gone here. Electron kept its origin then and tells that as the address.
    return requestingUrl
  }
  const [origin] = origins
  return origins.size === 1 && origin ? origin : ''
}

export function configureWebsiteSessionPermissions({
  configuredSessions,
  session,
  scope,
  onPermissionCheck,
  onPermissionRequest,
  onDownload,
}: {
  configuredSessions: WeakSet<Session>
  session: Session
  /** Whose answers count in this session. */
  scope: BrowserProfileScopeInput
  onPermissionCheck?: (check: WebsitePermissionCheck) => boolean
  onPermissionRequest?: (request: WebsitePermissionRequest) => void
  onDownload?: (contents: WebContents, item: DownloadItem) => void
}): void {
  if (configuredSessions.has(session)) {
    return
  }

  configuredSessions.add(session)

  session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const { mediaType } = details
    return (
      onPermissionCheck?.({ contents, scope, permission, mediaType, requestingOrigin }) === true
    )
  })

  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (onPermissionRequest) {
      onPermissionRequest({
        contents,
        scope,
        permission,
        mediaTypes: 'mediaTypes' in details ? details.mediaTypes : undefined,
        requestingOrigin: resolveRequestingOrigin(contents, permission, details),
        requestingUrl: details.requestingUrl,
        callback,
      })
      return
    }

    callback(false)
  })

  session.on('will-download', (_event, item, contents) => {
    onDownload?.(contents, item)
  })
}

export function configureWebsiteViewAppearance(view: WebContentsView): void {
  view.setBackgroundColor(WEBSITE_VIEW_BACKGROUND)
  view.setBorderRadius(WEBSITE_VIEW_BORDER_RADIUS)
}
