import { BrowserWindow } from 'electron'
import type { WebContents } from 'electron'

const KEYS = ['shift', 'control', 'alt', 'meta'] as const
type ModifierKey = (typeof KEYS)[number]

/** By app window, because the keyboard moves between the app and its pages. */
const heldKeys = new WeakMap<BrowserWindow, ModifierKey[]>()

/** The modifier keys that are down. Electron leaves them out of `before-mouse-event`. */
export function heldModifierKeys(window: BrowserWindow): ModifierKey[] {
  return heldKeys.get(window) ?? []
}

/** Hears the modifier keys of `contents` while these have the keyboard. */
export function hearModifierKeys(contents: WebContents): () => void {
  const onKey = (_event: Electron.Event, input: Electron.Input) => {
    const window = BrowserWindow.fromWebContents(contents)
    if (window) {
      heldKeys.set(
        window,
        KEYS.filter(key => input[key]),
      )
    }
  }
  contents.on('before-input-event', onKey)
  return () => {
    contents.removeListener('before-input-event', onKey)
  }
}

/** The part of the app window. Only macOS needs it, see `returnCoveredMouseToApp`. */
export function hearModifierKeysOfApp(
  window: BrowserWindow,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform !== 'darwin') {
    return
  }
  hearModifierKeys(window.webContents)
  // A window without the keyboard does not hear a key go up.
  window.on('blur', () => heldKeys.delete(window))
}
