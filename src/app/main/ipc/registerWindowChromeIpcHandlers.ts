import { BrowserWindow, ipcMain } from 'electron'
import type { IpcMainInvokeEvent, TitleBarOverlay } from 'electron'
import { IPC_CHANNELS } from '../../../shared/contracts/ipc'
import type {
  SetWindowChromeThemeInput,
  WindowFocusState,
  WindowFullScreenState,
} from '../../../shared/contracts/dto'
import type { IpcRegistrationDisposable } from './types'
import { registerHandledIpc } from '../../../platform/ipc/registerHandledIpc'

/** The app header (`--cove-app-header-height`), which holds the window buttons. */
const WINDOW_CHROME_HEIGHT_PX = 44

/** `hiddenInset` puts the traffic lights where a 36px header needs them; they are 14px high. */
const TRAFFIC_LIGHT_POSITION = { x: 12, y: (WINDOW_CHROME_HEIGHT_PX - 14) / 2 }

function resolveTitleBarOverlay(theme: SetWindowChromeThemeInput['theme']): TitleBarOverlay {
  return {
    color: '#00000000',
    symbolColor: theme === 'light' ? '#475569' : '#dbeafe',
    height: WINDOW_CHROME_HEIGHT_PX,
  }
}

function normalizeSetWindowChromeThemeInput(
  payload: SetWindowChromeThemeInput,
): SetWindowChromeThemeInput {
  if (!payload || (payload.theme !== 'light' && payload.theme !== 'dark')) {
    throw new Error('Invalid window chrome theme payload')
  }

  return payload
}

export function registerWindowChromeIpcHandlers(): IpcRegistrationDisposable {
  registerHandledIpc(
    IPC_CHANNELS.windowChromeSetTheme,
    (event: IpcMainInvokeEvent, payload: SetWindowChromeThemeInput) => {
      const normalized = normalizeSetWindowChromeThemeInput(payload)
      const targetWindow = BrowserWindow.fromWebContents(event.sender)

      if (!targetWindow || targetWindow.isDestroyed() || process.platform !== 'win32') {
        return
      }

      targetWindow.setTitleBarOverlay(resolveTitleBarOverlay(normalized.theme))
    },
    { defaultErrorCode: 'common.unexpected' },
  )

  registerHandledIpc(
    IPC_CHANNELS.windowChromeGetFullScreen,
    (event: IpcMainInvokeEvent): WindowFullScreenState => {
      const targetWindow = BrowserWindow.fromWebContents(event.sender)
      return {
        isFullScreen: Boolean(
          targetWindow && !targetWindow.isDestroyed() && targetWindow.isFullScreen(),
        ),
      }
    },
    { defaultErrorCode: 'common.unexpected' },
  )

  registerHandledIpc(
    IPC_CHANNELS.windowChromeGetFocus,
    (event: IpcMainInvokeEvent): WindowFocusState => {
      const targetWindow = BrowserWindow.fromWebContents(event.sender)
      return {
        isFocused: Boolean(targetWindow && !targetWindow.isDestroyed() && targetWindow.isFocused()),
      }
    },
    { defaultErrorCode: 'common.unexpected' },
  )

  return {
    dispose: () => {
      ipcMain.removeHandler(IPC_CHANNELS.windowChromeSetTheme)
      ipcMain.removeHandler(IPC_CHANNELS.windowChromeGetFullScreen)
      ipcMain.removeHandler(IPC_CHANNELS.windowChromeGetFocus)
    },
  }
}

export { WINDOW_CHROME_HEIGHT_PX, TRAFFIC_LIGHT_POSITION, resolveTitleBarOverlay }
