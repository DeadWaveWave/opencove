import type { BrowserWindow } from 'electron'
import { IPC_CHANNELS } from '../../../shared/contracts/ipc'
import type { WindowFocusState } from '../../../shared/contracts/dto'

/**
 * Tells the window's renderer when it gains or loses focus, so a countdown can wait while
 * OpenCove is behind another app, minimised or hidden. The renderer's own focus signals cannot tell (see
 * docs/agent/ATTENTION.md). The listeners live as long as the window.
 */
export function broadcastWindowFocus(window: BrowserWindow): void {
  // `isFocused` is a fixed answer, or asks the window (restore and show do not imply focus).
  const send = (isFocused: boolean | (() => boolean)) => () => {
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      return
    }

    const state: WindowFocusState = {
      isFocused: typeof isFocused === 'function' ? isFocused() : isFocused,
    }
    window.webContents.send(IPC_CHANNELS.windowChromeFocusChanged, state)
  }

  window.on('focus', send(true))
  window.on('blur', send(false))
  // Chromium's own occlusion detection never sees a minimised or hidden window as "behind".
  window.on('minimize', send(false))
  window.on('hide', send(false))
  const ask = () => window.isFocused()
  window.on('restore', send(ask))
  window.on('show', send(ask))
}
