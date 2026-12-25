import type { MenuItemConstructorOptions } from 'electron'

/**
 * Zoom roles (resetZoom, zoomIn, zoomOut) are left out on macOS: they change the page zoom factor,
 * which breaks the positions of native WebContentsViews. The canvas zooms with its own gestures.
 */
const MAC_MENU: MenuItemConstructorOptions[] = [
  {
    role: 'appMenu',
    submenu: [
      { role: 'about' },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit', accelerator: '' },
    ],
  },
  { role: 'fileMenu', submenu: [] },
  { role: 'editMenu' },
  {
    label: 'View',
    submenu: [
      { role: 'reload' },
      { role: 'forceReload' },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  },
  { role: 'windowMenu' },
]

/**
 * Electron's own menu, except that closing the app window has no key. Its Ctrl+W would close the
 * whole app whenever the page leaves that key alone.
 */
const WINDOWS_AND_LINUX_MENU: MenuItemConstructorOptions[] = [
  { role: 'fileMenu' },
  { role: 'editMenu' },
  { role: 'viewMenu' },
  {
    label: 'Window',
    submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close', accelerator: '' }],
  },
]

export function resolveApplicationMenu(platform: string): MenuItemConstructorOptions[] {
  return platform === 'darwin' ? MAC_MENU : WINDOWS_AND_LINUX_MENU
}
