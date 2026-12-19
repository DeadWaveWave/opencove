import { BrowserWindow, ipcMain } from 'electron'
import type { IpcRegistrationDisposable } from '@app/main/ipc/types'
import { registerHandledIpc } from '@shared/mainIpc/registerHandledIpc'
import { IPC_CHANNELS } from '@shared/contracts/ipc'
import type { PrepareIssueReportResult } from '@shared/contracts/dto'
import type { IssueReportService } from '../../infrastructure/main/IssueReportService'
import {
  normalizeOpenIssueReportGithubPayload,
  normalizePrepareIssueReportPayload,
  normalizeShowIssueReportFilePayload,
} from './validate'

export function registerIssueReportIpcHandlers(
  service: IssueReportService,
): IpcRegistrationDisposable {
  registerHandledIpc(
    IPC_CHANNELS.issueReportPrepare,
    async (event, payload): Promise<PrepareIssueReportResult> => {
      const input = normalizePrepareIssueReportPayload(payload)
      const ownerWindow =
        typeof BrowserWindow !== 'undefined' && typeof BrowserWindow.fromWebContents === 'function'
          ? BrowserWindow.fromWebContents(event.sender)
          : null
      if (input.uiGeometry && ownerWindow) {
        input.uiGeometry.browserWindow = {
          bounds: ownerWindow.getBounds(),
          contentBounds: ownerWindow.getContentBounds(),
          zoomFactor: event.sender.getZoomFactor(),
          maximized: ownerWindow.isMaximized(),
          fullscreen: ownerWindow.isFullScreen(),
        }
      }
      return await service.prepare(input)
    },
    { defaultErrorCode: 'issue_report.prepare_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.issueReportOpenGithub,
    async (_event, payload): Promise<void> => {
      const normalized = normalizeOpenIssueReportGithubPayload(payload)
      await service.openGithubIssue(normalized.githubIssueUrl)
    },
    { defaultErrorCode: 'issue_report.open_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.issueReportShowFile,
    async (_event, payload): Promise<void> => {
      const normalized = normalizeShowIssueReportFilePayload(payload)
      await service.showReportFile(normalized.reportPath)
    },
    { defaultErrorCode: 'issue_report.show_file_failed' },
  )

  return {
    dispose: () => {
      ipcMain.removeHandler(IPC_CHANNELS.issueReportPrepare)
      ipcMain.removeHandler(IPC_CHANNELS.issueReportOpenGithub)
      ipcMain.removeHandler(IPC_CHANNELS.issueReportShowFile)
    },
  }
}
