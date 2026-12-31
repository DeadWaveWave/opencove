import type { DownloadItem, WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import type {
  BrowserDownloadState,
  BrowserProfileScopeInput,
  WebsiteWindowEventPayload,
} from '../../../shared/contracts/dto'
import type { BrowserProfileStore } from '../../../contexts/browser/infrastructure/main/BrowserProfileStore'
import type { WebsiteWindowRuntime } from './websiteWindowRuntime'
import { findWebsiteWindowRuntimeByContents } from './websiteWindowNavigationOps'

export type BrowserProfileStoreResolver = () => Promise<BrowserProfileStore>

export class WebsiteWindowBrowserIntegration {
  private downloadItemById = new Map<string, DownloadItem>()

  public constructor(
    private readonly options: {
      getBrowserProfileStore?: BrowserProfileStoreResolver
      getRuntimes: () => Iterable<WebsiteWindowRuntime>
      emit: (payload: WebsiteWindowEventPayload) => void
    },
  ) {}

  public dispose(): void {
    this.downloadItemById.clear()
  }

  public cancelDownload(downloadId: string): void {
    const normalized = downloadId.trim()
    if (normalized.length === 0) {
      return
    }

    this.downloadItemById.get(normalized)?.cancel()
  }

  public recordHistoryVisit(runtime: WebsiteWindowRuntime): void {
    if (!this.options.getBrowserProfileStore || runtime.sessionMode === 'incognito') {
      return
    }

    const url = runtime.url?.trim() ?? ''
    if (url.length === 0) {
      return
    }

    void this.options
      .getBrowserProfileStore()
      .then(store => {
        store.recordHistoryVisit(
          { sessionMode: runtime.sessionMode, profileId: runtime.profileId },
          { url, title: runtime.title, faviconUrl: runtime.faviconUrl },
        )
      })
      .catch(() => undefined)
  }

  public handlePermissionCheck(
    _contents: WebContents | null,
    _permission: string,
    _origin: string,
  ): boolean {
    return false
  }

  public handleDownload(contents: WebContents, item: DownloadItem): void {
    const runtime = findWebsiteWindowRuntimeByContents(this.options.getRuntimes(), contents)
    const downloadId = randomUUID()
    const url = item.getURL()
    const filename = item.getFilename()
    const scope: BrowserProfileScopeInput = {
      sessionMode: runtime?.sessionMode ?? 'shared',
      profileId: runtime?.profileId ?? null,
    }

    this.downloadItemById.set(downloadId, item)
    this.createDownloadRecord(scope, downloadId, item, url, filename)

    const publish = (state: BrowserDownloadState, error: string | null = null) => {
      const totalBytes = item.getTotalBytes()
      const payload = {
        type: 'download' as const,
        nodeId: runtime?.nodeId ?? null,
        downloadId,
        url,
        filename,
        receivedBytes: item.getReceivedBytes(),
        totalBytes: totalBytes > 0 ? totalBytes : null,
        state,
        savePath: item.getSavePath() || null,
        error,
      }
      this.options.emit(payload)
      this.updateDownloadRecord(downloadId, payload, error)
    }

    item.on('updated', (_event, state) => {
      publish(state)
    })
    item.once('done', (_event, state) => {
      this.downloadItemById.delete(downloadId)
      publish(state)
    })
    publish('progressing')
  }

  private createDownloadRecord(
    scope: BrowserProfileScopeInput,
    id: string,
    item: DownloadItem,
    url: string,
    filename: string,
  ): void {
    if (!this.options.getBrowserProfileStore) {
      return
    }

    void this.options
      .getBrowserProfileStore()
      .then(store => {
        store.createDownload(scope, { id, url, filename, savePath: item.getSavePath() || null })
      })
      .catch(() => undefined)
  }

  private updateDownloadRecord(
    id: string,
    payload: Extract<WebsiteWindowEventPayload, { type: 'download' }>,
    error: string | null,
  ): void {
    if (!this.options.getBrowserProfileStore) {
      return
    }

    void this.options
      .getBrowserProfileStore()
      .then(store => {
        store.updateDownload(id, {
          state: payload.state,
          receivedBytes: payload.receivedBytes,
          totalBytes: payload.totalBytes,
          savePath: payload.savePath,
          endedAt: payload.state === 'progressing' ? null : new Date().toISOString(),
          error,
        })
      })
      .catch(() => undefined)
  }
}
