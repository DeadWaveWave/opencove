import { ipcMain, shell } from 'electron'
import { IPC_CHANNELS } from '../../../../shared/contracts/ipc'
import type { IpcChannel } from '../../../../shared/contracts/ipc'
import type {
  BrowserDownloadIdInput,
  ClearBrowserHistoryInput,
  DeleteBrowserBookmarkInput,
  DeleteBrowserHistoryInput,
  FindBrowserBookmarkInput,
  GetBrowserHomepageInput,
  ListBrowserBookmarksInput,
  ListBrowserDownloadsInput,
  ListBrowserHistoryInput,
  RespondBrowserPermissionInput,
  SetBrowserHomepageInput,
  UpsertBrowserBookmarkInput,
} from '../../../../shared/contracts/dto'
import type { IpcRegistrationDisposable } from '../../../../app/main/ipc/types'
import { registerHandledIpc } from '../../../../platform/ipc/registerHandledIpc'
import type { BrowserProfileStore } from '../../infrastructure/main/BrowserProfileStore'

type StoreResolver = () => Promise<BrowserProfileStore>

// Open website windows are owned by the main composition root, which supplies these operations.
export interface BrowserWebsiteWindowControls {
  cancelDownload: (downloadId: string) => void
  respondPermission: (response: RespondBrowserPermissionInput) => void
}

function registerBrowserProfileHandler<TResult>(
  channel: IpcChannel,
  handler: (payload: unknown) => Promise<TResult> | TResult,
): void {
  registerHandledIpc<TResult, unknown>(channel, (_event, payload) => handler(payload), {
    defaultErrorCode: 'common.unexpected',
  })
}

function normalizeScope<T extends object>(payload: unknown): T & GetBrowserHomepageInput {
  const record =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {}
  const sessionMode =
    record.sessionMode === 'incognito' || record.sessionMode === 'profile'
      ? record.sessionMode
      : 'shared'
  const profileId = typeof record.profileId === 'string' ? record.profileId.trim() : ''
  return {
    ...(record as T),
    sessionMode,
    profileId: sessionMode === 'profile' && profileId.length > 0 ? profileId : null,
  } as T & GetBrowserHomepageInput
}

function normalizeIdPayload(payload: BrowserDownloadIdInput): BrowserDownloadIdInput {
  if (!payload || typeof payload.id !== 'string' || payload.id.trim().length === 0) {
    throw new Error('Invalid browser profile payload')
  }

  return { id: payload.id.trim() }
}

function normalizePermissionResponse(
  payload: RespondBrowserPermissionInput,
): RespondBrowserPermissionInput {
  if (
    !payload ||
    typeof payload.promptId !== 'string' ||
    payload.promptId.trim().length === 0 ||
    (payload.decision !== 'allow' && payload.decision !== 'deny') ||
    typeof payload.remember !== 'boolean'
  ) {
    throw new Error('Invalid permission response')
  }

  return {
    promptId: payload.promptId.trim(),
    decision: payload.decision,
    remember: payload.remember,
  }
}

export function registerBrowserProfileIpcHandlers(
  getStore: StoreResolver,
  websiteWindows: BrowserWebsiteWindowControls,
): IpcRegistrationDisposable {
  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileGetHomepage, async payload => {
    const store = await getStore()
    return store.getHomepage(normalizeScope<GetBrowserHomepageInput>(payload))
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileSetHomepage, async payload => {
    const input = normalizeScope<SetBrowserHomepageInput>(payload)
    if (typeof input.url !== 'string') {
      throw new Error('Invalid homepage URL')
    }
    const store = await getStore()
    store.setHomepage(input, input.url)
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileListHistory, async payload => {
    const input = normalizeScope<ListBrowserHistoryInput>(payload)
    const store = await getStore()
    return store.listHistory(input, { query: input.query, limit: input.limit })
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileDeleteHistory, async payload => {
    const input = normalizeScope<DeleteBrowserHistoryInput>(payload)
    if (typeof input.id !== 'string') {
      throw new Error('Invalid history id')
    }
    const store = await getStore()
    store.deleteHistoryEntry(input, input.id)
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileClearHistory, async payload => {
    const input = normalizeScope<ClearBrowserHistoryInput>(payload)
    const store = await getStore()
    store.clearHistory(input, typeof input.sinceIso === 'string' ? input.sinceIso : null)
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileListBookmarks, async payload => {
    const input = normalizeScope<ListBrowserBookmarksInput>(payload)
    const store = await getStore()
    return store.listBookmarks(input, { query: input.query, limit: input.limit })
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileFindBookmark, async payload => {
    const input = normalizeScope<FindBrowserBookmarkInput>(payload)
    if (typeof input.url !== 'string') {
      return null
    }
    const store = await getStore()
    return store.findBookmarkByUrl(input, input.url)
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileUpsertBookmark, async payload => {
    const input = normalizeScope<UpsertBrowserBookmarkInput>(payload)
    if (typeof input.url !== 'string') {
      throw new Error('Invalid bookmark URL')
    }
    const store = await getStore()
    return store.upsertBookmark(input)
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileDeleteBookmark, async payload => {
    const input = normalizeScope<DeleteBrowserBookmarkInput>(payload)
    if (typeof input.id !== 'string') {
      throw new Error('Invalid bookmark id')
    }
    const store = await getStore()
    store.deleteBookmark(input, input.id)
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileListDownloads, async payload => {
    const input = normalizeScope<ListBrowserDownloadsInput>(payload)
    const store = await getStore()
    return store.listDownloads(input, { limit: input.limit })
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileClearDownloads, async payload => {
    const input = normalizeScope<ListBrowserDownloadsInput>(payload)
    const store = await getStore()
    store.clearDownloads(input)
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileCancelDownload, payload => {
    const input = normalizeIdPayload(payload as BrowserDownloadIdInput)
    websiteWindows.cancelDownload(input.id)
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileShowDownload, async payload => {
    const input = normalizeIdPayload(payload as BrowserDownloadIdInput)
    const store = await getStore()
    const match = store.getDownloadById(input.id)
    if (match?.savePath) {
      shell.showItemInFolder(match.savePath)
    }
  })

  registerBrowserProfileHandler(IPC_CHANNELS.browserProfileRespondPermission, payload => {
    websiteWindows.respondPermission(
      normalizePermissionResponse(payload as RespondBrowserPermissionInput),
    )
  })

  return {
    dispose: () => {
      for (const channel of [
        IPC_CHANNELS.browserProfileGetHomepage,
        IPC_CHANNELS.browserProfileSetHomepage,
        IPC_CHANNELS.browserProfileListHistory,
        IPC_CHANNELS.browserProfileDeleteHistory,
        IPC_CHANNELS.browserProfileClearHistory,
        IPC_CHANNELS.browserProfileListBookmarks,
        IPC_CHANNELS.browserProfileFindBookmark,
        IPC_CHANNELS.browserProfileUpsertBookmark,
        IPC_CHANNELS.browserProfileDeleteBookmark,
        IPC_CHANNELS.browserProfileListDownloads,
        IPC_CHANNELS.browserProfileClearDownloads,
        IPC_CHANNELS.browserProfileCancelDownload,
        IPC_CHANNELS.browserProfileShowDownload,
        IPC_CHANNELS.browserProfileRespondPermission,
      ]) {
        ipcMain.removeHandler(channel)
      }
    },
  }
}
