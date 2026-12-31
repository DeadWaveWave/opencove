import type { WebContents } from 'electron'
import type { WebsiteWindowManager } from './WebsiteWindowManager'
import type { RespondBrowserPermissionInput } from '../../../shared/contracts/dto'

const managers = new Set<WebsiteWindowManager>()

export function registerWebsiteWindowManager(manager: WebsiteWindowManager): () => void {
  managers.add(manager)
  return () => {
    managers.delete(manager)
  }
}

/** The node whose page `contents` is, or null when it is no website window's page. */
export function findWebsiteWindowNodeIdAcrossManagers(contents: WebContents): string | null {
  for (const manager of managers) {
    const nodeId = manager.findNodeIdByContents(contents)
    if (nodeId) {
      return nodeId
    }
  }
  return null
}

export async function closeWebsiteWindowNodeAcrossManagers(nodeId: string): Promise<void> {
  await Promise.allSettled(
    [...managers].map(async manager => {
      await Promise.resolve(manager.close(nodeId))
    }),
  )
}

export function cancelWebsiteWindowDownloadAcrossManagers(downloadId: string): void {
  for (const manager of managers) {
    manager.cancelDownload(downloadId)
  }
}

export function respondWebsiteWindowPermissionAcrossManagers(
  response: RespondBrowserPermissionInput,
): void {
  for (const manager of managers) {
    manager.respondPermissionRequest(response)
  }
}
