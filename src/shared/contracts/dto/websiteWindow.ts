export type WebsiteWindowSessionMode = 'shared' | 'incognito' | 'profile'

export type WebsiteWindowLifecycle = 'active' | 'warm' | 'cold'

export interface WebsiteWindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface WebsiteWindowPolicy {
  enabled: boolean
  maxActiveCount: number
  discardAfterMinutes: number
  keepAliveHosts: string[]
}

export interface ConfigureWebsiteWindowPolicyInput {
  policy: WebsiteWindowPolicy
}

export interface SetWebsiteWindowOccludedInput {
  occluded: boolean
}

export interface ActivateWebsiteWindowInput {
  nodeId: string
  url: string
  pinned: boolean
  sessionMode: WebsiteWindowSessionMode
  profileId: string | null
  bounds?: WebsiteWindowBounds | null
  viewportBounds?: WebsiteWindowBounds | null
  canvasZoom?: number | null
}

export interface SetWebsiteWindowBoundsInput {
  nodeId: string
  bounds: WebsiteWindowBounds
  viewportBounds?: WebsiteWindowBounds | null
  canvasZoom?: number | null
}

export interface NavigateWebsiteWindowInput {
  nodeId: string
  url: string
}

export interface WebsiteWindowNodeIdInput {
  nodeId: string
}

export interface FindWebsiteWindowInput {
  nodeId: string
  query: string
  forward?: boolean | null
  findNext?: boolean | null
}

export interface SetWebsiteWindowPinnedInput {
  nodeId: string
  pinned: boolean
}

export interface SetWebsiteWindowSessionInput {
  nodeId: string
  sessionMode: WebsiteWindowSessionMode
  profileId: string | null
}

export interface CaptureWebsiteWindowSnapshotInput {
  nodeId: string
  quality?: number | null
}

/** A question of the page now loaded in a website window, which waits for the answer. */
export interface WebsiteWindowPermissionPrompt {
  promptId: string
  /** The site that asks. Null for content without an address, such as a frame made by a script. */
  origin: string | null
  /** What the page asks for: at least one name, and `camera` and `microphone` apart. */
  permissions: string[]
  /** False when main keeps no answer: in a private session, and for a page without an origin. */
  canRemember: boolean
}

export interface WebsiteWindowStateEvent {
  type: 'state'
  nodeId: string
  lifecycle: WebsiteWindowLifecycle
  isOccluded: boolean
  url: string | null
  title: string | null
  isLoading: boolean
  canGoBack: boolean
  canGoForward: boolean
  faviconUrl: string | null
  /** Every open question, the oldest first. Main owns the list; the renderer only shows it. */
  permissionPrompts: WebsiteWindowPermissionPrompt[]
}

export interface WebsiteWindowSnapshotEvent {
  type: 'snapshot'
  nodeId: string
  dataUrl: string | null
}

export interface WebsiteWindowClosedEvent {
  type: 'closed'
  nodeId: string
}

export interface WebsiteWindowErrorEvent {
  type: 'error'
  nodeId: string
  message: string
}

export interface WebsiteWindowOpenUrlEvent {
  type: 'open-url'
  sourceNodeId: string
  url: string
}

export interface WebsiteWindowFindResultEvent {
  type: 'find-result'
  nodeId: string
  requestId: number
  activeMatchOrdinal: number
  matches: number
  finalUpdate: boolean
}

export interface WebsiteWindowFindRequestEvent {
  type: 'find-request'
  nodeId: string
  requestId: number
}

export interface WebsiteWindowDownloadEvent {
  type: 'download'
  nodeId: string | null
  downloadId: string
  url: string
  filename: string
  receivedBytes: number
  totalBytes: number | null
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted'
  savePath: string | null
  error: string | null
}

export type WebsiteWindowEventPayload =
  | WebsiteWindowStateEvent
  | WebsiteWindowSnapshotEvent
  | WebsiteWindowClosedEvent
  | WebsiteWindowErrorEvent
  | WebsiteWindowOpenUrlEvent
  | WebsiteWindowFindResultEvent
  | WebsiteWindowFindRequestEvent
  | WebsiteWindowDownloadEvent

/** An action a connected client applies to its own live view of a website node. */
export type WebsiteLiveViewAction = 'navigate' | 'reload' | 'back' | 'forward' | 'stop'

export interface WebsiteNavigateInput {
  nodeId: string
  url: string
}

export interface WebsiteControlInput {
  nodeId: string
  action: Exclude<WebsiteLiveViewAction, 'navigate'>
}

/**
 * `applied` counts the OpenCove windows that hold a live page for the node and acted on the
 * intent, as they reported it to the Worker. `notes` explains a warning in one sentence.
 */
export interface WebsiteLiveViewResult {
  changed: boolean
  revision: number
  node: { id: string; title: string; url: string }
  applied: number
  warnings: string[]
  notes?: string[]
}

/** One window's answer to a website.liveView event. */
export interface WebsiteLiveViewAckInput {
  requestId: string
  /** False when this window holds no live page for the node. */
  applied: boolean
  /** Why acting on the live page failed, when it did. */
  error?: string
  /** `received` claims before acting; `acted` reports the outcome of that claim. */
  phase?: 'received' | 'acted'
  claimId?: string
  /** Stable ID of the answering window. */
  clientId?: string
}
