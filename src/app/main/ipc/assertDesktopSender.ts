import { resolve } from 'node:path'
import { app, BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { createAppError } from '../../../../shared/errors/appError'
import {
  isAllowedNavigationTarget,
  resolveDevRendererOrigin,
} from '../../../../app/main/navigationGuards'

export function assertDesktopSender(event: IpcMainInvokeEvent): BrowserWindow {
  const owner = BrowserWindow.fromWebContents(event.sender)
  if (
    !owner ||
    owner.webContents !== event.sender ||
    !event.senderFrame ||
    event.senderFrame !== event.sender.mainFrame ||
    !isAllowedNavigationTarget(
      event.senderFrame.url,
      app.isPackaged ? null : resolveDevRendererOrigin(),
      resolve(__dirname, '../renderer'),
    )
  ) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Native file access requires the desktop application main frame.',
    })
  }
  return owner
}
