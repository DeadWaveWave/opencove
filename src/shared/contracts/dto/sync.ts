import type { CanvasFocusEventTarget } from './nodeControl'
import type { WebsiteLiveViewAction } from './websiteWindow'

export interface GetSyncStateResult {
  revision: number
  state: unknown | null
}

export type SyncEventPayload =
  | { type: 'connection_refused'; revision: number; error: import('./error').AppErrorDescriptor }
  | {
      type: 'app_state.updated'
      revision: number
      operationId: string
    }
  | {
      type: 'resync_required'
      revision: number
    }
  | {
      type: 'canvas.focus'
      revision: number
      projectId: string
      target: CanvasFocusEventTarget
      createdAt: string
    }
  | {
      /** Windows answer with website.liveView.ack; see WindowIntentRequests. */
      type: 'website.liveView'
      revision: number
      requestId: string
      nodeId: string
      action: WebsiteLiveViewAction
      url: string | null
      createdAt: string
    }
  | {
      /** Only a window that shows the project may claim it; see agent.reload.claim. */
      type: 'agent.reload_requested'
      revision: number
      requestId: string
      projectId: string
      nodeId: string
      createdAt: string
    }

export interface WriteSyncStateInput {
  state: unknown
  baseRevision?: number | null
  allowEmptyWorkspaceOverwrite?: boolean | null
}

export interface WriteSyncStateResult {
  revision: number
  corrected?: boolean
}

export interface CreateNoteInput {
  spaceId: string
  text?: string | null
  title?: string | null
  x?: number | null
  y?: number | null
  width?: number | null
  height?: number | null
}

export interface CreateNoteResult {
  revision: number
  projectId: string | null
  spaceId: string
  nodeId: string
}
