import { WebContentsView } from 'electron'
import type { DownloadItem, Session, WebContents } from 'electron'
import type { WebsiteWindowEventPayload } from '../../../shared/contracts/dto'
import type { WebsiteWindowRuntime } from './websiteWindowRuntime'
import { disposeWebsiteWindowDeviceMetrics } from './websiteWindowDeviceMetrics'
import {
  configureWebsiteViewAppearance,
  configureWebsiteSessionPermissions,
  resolveWebsiteViewPartition,
} from './websiteWindowView'
import {
  configureWebsiteWebContents,
  registerWebsiteWebContentsRuntimeListeners,
} from './websiteWindowWebContents'

export function ensureWebsiteWindowView({
  runtime,
  configuredSessions,
  emitState,
  emit,
  flushPendingSnapshot,
  recordHistoryVisit,
  onPermissionCheck,
  onPermissionRequest,
  onDocumentEnd,
  onDownload,
}: {
  runtime: WebsiteWindowRuntime
  configuredSessions: WeakSet<Session>
  emitState: (runtime: WebsiteWindowRuntime) => void
  emit: (payload: WebsiteWindowEventPayload) => void
  flushPendingSnapshot: (runtime: WebsiteWindowRuntime) => void
  recordHistoryVisit?: (runtime: WebsiteWindowRuntime) => void
  onPermissionCheck?: (contents: WebContents | null, permission: string, origin: string) => boolean
  onPermissionRequest?: (
    contents: WebContents,
    permission: string,
    origin: string,
    callback: (granted: boolean) => void,
  ) => void
  /** The page that `contents` showed is gone. */
  onDocumentEnd: (contents: WebContents) => void
  onDownload?: (contents: WebContents, item: DownloadItem) => void
}): void {
  if (runtime.view) {
    try {
      if (!runtime.view.webContents.isDestroyed()) {
        return
      }
    } catch {
      // fallthrough
    }

    if (runtime.hostView) {
      try {
        runtime.hostView.removeChildView(runtime.view)
      } catch {
        // ignore - host/view may already be gone during shutdown
      }
    }

    try {
      disposeWebsiteWindowDeviceMetrics({ runtime, contents: runtime.view.webContents })
    } catch {
      runtime.deviceMetricsDebuggerAttached = false
      runtime.deviceMetricsScaleFactor = null
      runtime.deviceMetricsWidth = null
      runtime.deviceMetricsHeight = null
      runtime.deviceMetricsVersion += 1
    }

    runtime.scrollbarCssKey = null
    runtime.scrollbarCssSizePx = null
    runtime.scrollbarCssVersion += 1
    runtime.view = null
  }

  const { partition, session } = resolveWebsiteViewPartition({
    sessionMode: runtime.sessionMode,
    profileId: runtime.profileId,
  })

  configureWebsiteSessionPermissions({
    configuredSessions,
    session,
    onPermissionCheck,
    onPermissionRequest,
    onDownload,
  })

  const view = new WebContentsView({
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  configureWebsiteViewAppearance(view)
  // Read once: a view gives up its contents when they are destroyed.
  const contents = view.webContents
  configureWebContents(runtime.nodeId, contents, emit)

  runtime.snapshotDocumentReady = false
  runtime.view = view
  runtime.disposeWebContentsListeners = registerWebsiteWebContentsRuntimeListeners({
    runtime,
    contents,
    emitState: nextRuntime => {
      emitState(nextRuntime)
    },
    emit: payload => {
      emit(payload)
    },
    flushPendingSnapshot: nextRuntime => {
      flushPendingSnapshot(nextRuntime)
    },
    recordHistoryVisit,
    onDocumentEnd: () => onDocumentEnd(contents),
  })
}

function configureWebContents(
  nodeId: string,
  contents: WebContents,
  emit: (payload: WebsiteWindowEventPayload) => void,
): void {
  configureWebsiteWebContents({
    nodeId,
    contents,
    emit: payload => {
      emit(payload)
    },
  })
}
