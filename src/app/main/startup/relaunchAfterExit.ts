import { app } from 'electron'
import { realpathSync } from 'node:fs'
import { sep } from 'node:path'

/**
 * The AppImage file this process runs from, or null. A terminal inside another AppImage passes that
 * app's variables on, so they count only when the running program is in the mount they name.
 */
function resolveOwnAppImagePath(): string | null {
  const { APPIMAGE: appImage, APPDIR: mount } = process.env
  if (!appImage || !mount) {
    return null
  }
  try {
    return process.execPath.startsWith(`${realpathSync(mount)}${sep}`) ? appImage : null
  } catch {
    return null
  }
}

/**
 * Every restart of the app goes through here. The new process starts as soon as this one, and with it
 * the single-instance lock, is gone; the caller ends this one.
 */
export function relaunchAfterExit(): void {
  // The program file of a running AppImage is in a mount that ends with this process. With an
  // `execPath` of its own, Electron no longer adds the arguments by itself.
  const appImage = resolveOwnAppImagePath()
  app.relaunch(appImage ? { execPath: appImage, args: process.argv.slice(1) } : undefined)
}
