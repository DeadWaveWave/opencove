import { create } from 'zustand'
import type {
  WebsiteWindowDownloadEvent,
  WebsiteWindowEventPayload,
  WebsiteWindowFindResultEvent,
  WebsiteWindowLifecycle,
  WebsiteWindowPermissionPrompt,
} from '@shared/contracts/dto'

export type WebsiteWindowRuntimeState = {
  lifecycle: WebsiteWindowLifecycle
  isOccluded: boolean
  url: string | null
  title: string | null
  isLoading: boolean
  canGoBack: boolean
  canGoForward: boolean
  faviconUrl: string | null
  snapshotDataUrl: string | null
  errorMessage: string | null
  findResult: WebsiteWindowFindResultEvent | null
  findRequestId: number
  downloads: WebsiteWindowDownloadEvent[]
  permissionPrompts: WebsiteWindowPermissionPrompt[]
}

type WebsiteWindowStoreState = {
  runtimeByNodeId: Record<string, WebsiteWindowRuntimeState | undefined>
  resumeOnMountByNodeId: Record<string, true | undefined>
  markResumeOnMount: (nodeId: string) => void
  takeResumeOnMount: (nodeId: string) => boolean
  applyEvent: (event: WebsiteWindowEventPayload) => void
  clearNode: (nodeId: string) => void
  clearAll: () => void
}

function resolveDefaultRuntime(): WebsiteWindowRuntimeState {
  return {
    lifecycle: 'cold',
    isOccluded: false,
    url: null,
    title: null,
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    faviconUrl: null,
    snapshotDataUrl: null,
    errorMessage: null,
    findResult: null,
    findRequestId: 0,
    downloads: [],
    permissionPrompts: [],
  }
}

/**
 * State events are frequent and carry the full list. An unchanged list keeps its identity, so the
 * window does not render for it. A prompt never changes, so its id stands for its content.
 */
function isSamePromptList(
  a: readonly WebsiteWindowPermissionPrompt[],
  b: readonly WebsiteWindowPermissionPrompt[],
): boolean {
  return a.length === b.length && a.every((prompt, index) => prompt.promptId === b[index].promptId)
}

export const useWebsiteWindowStore = create<WebsiteWindowStoreState>(set => ({
  runtimeByNodeId: {},
  resumeOnMountByNodeId: {},
  markResumeOnMount: nodeId => {
    set(state => ({ resumeOnMountByNodeId: { ...state.resumeOnMountByNodeId, [nodeId]: true } }))
  },
  takeResumeOnMount: nodeId => {
    let resume = false
    set(state => {
      if (!state.resumeOnMountByNodeId[nodeId]) {
        return state
      }
      resume = true
      const resumeOnMountByNodeId = { ...state.resumeOnMountByNodeId }
      delete resumeOnMountByNodeId[nodeId]
      return { resumeOnMountByNodeId }
    })
    return resume
  },
  applyEvent: event => {
    set(state => {
      const runtimeByNodeId = { ...state.runtimeByNodeId }

      if (event.type === 'closed') {
        delete runtimeByNodeId[event.nodeId]
        return { runtimeByNodeId }
      }

      if (event.type === 'open-url') {
        return state
      }

      if (!('nodeId' in event) || typeof event.nodeId !== 'string') {
        return state
      }

      const previous = runtimeByNodeId[event.nodeId] ?? resolveDefaultRuntime()
      const next: WebsiteWindowRuntimeState =
        event.type === 'state'
          ? {
              ...previous,
              lifecycle: event.lifecycle,
              isOccluded: event.isOccluded,
              url: event.url,
              title: event.title,
              isLoading: event.isLoading,
              canGoBack: event.canGoBack,
              canGoForward: event.canGoForward,
              faviconUrl: event.faviconUrl,
              permissionPrompts: isSamePromptList(
                previous.permissionPrompts,
                event.permissionPrompts,
              )
                ? previous.permissionPrompts
                : event.permissionPrompts,
              snapshotDataUrl: previous.snapshotDataUrl,
              errorMessage: null,
            }
          : event.type === 'snapshot'
            ? { ...previous, snapshotDataUrl: event.dataUrl }
            : event.type === 'error'
              ? { ...previous, errorMessage: event.message }
              : event.type === 'find-result'
                ? {
                    ...previous,
                    findResult: event,
                  }
                : event.type === 'find-request'
                  ? {
                      ...previous,
                      findRequestId: event.requestId,
                    }
                  : event.type === 'download'
                    ? {
                        ...previous,
                        downloads: [
                          event,
                          ...previous.downloads.filter(
                            item => item.downloadId !== event.downloadId,
                          ),
                        ].slice(0, 5),
                      }
                    : previous

      runtimeByNodeId[event.nodeId] = next
      return { runtimeByNodeId }
    })
  },
  clearNode: nodeId => {
    const normalized = nodeId.trim()
    if (normalized.length === 0) {
      return
    }

    set(state => {
      if (!state.runtimeByNodeId[normalized] && !state.resumeOnMountByNodeId[normalized]) {
        return state
      }

      const runtimeByNodeId = { ...state.runtimeByNodeId }
      const resumeOnMountByNodeId = { ...state.resumeOnMountByNodeId }
      delete runtimeByNodeId[normalized]
      delete resumeOnMountByNodeId[normalized]
      return { runtimeByNodeId, resumeOnMountByNodeId }
    })
  },
  clearAll: () => {
    set({ runtimeByNodeId: {}, resumeOnMountByNodeId: {} })
  },
}))
