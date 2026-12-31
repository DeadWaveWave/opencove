import { once } from 'node:events'
import type { Server } from 'node:http'
import type { ElectronApplication, Page } from '@playwright/test'

const WEBSITE_WINDOW_TEST_POLICY = {
  enabled: true,
  maxActiveCount: 1,
  discardAfterMinutes: 20,
  keepAliveHosts: [],
} as const

interface WebsiteRuntimeState {
  hostAttachedToWindow: boolean
  /** Main hides a view without moving it, so `hostBounds` of a hidden page are stale. */
  hostVisible: boolean
  lifecycle: string
  viewBounds: {
    x: number
    y: number
    width: number
    height: number
  } | null
  hostBounds: {
    x: number
    y: number
    width: number
    height: number
  } | null
  zoomFactor: number | null
  innerWidth: number | null
  hasSnapshot: boolean
}

export async function readWebsiteRuntimeState(
  electronApp: ElectronApplication,
  nodeId: string,
): Promise<WebsiteRuntimeState | null> {
  return await electronApp.evaluate(async ({ BrowserWindow }, targetNodeId) => {
    const win = BrowserWindow.getAllWindows()[0]
    const manager = win.__opencoveWebsiteWindowManager
    const runtime = manager?.runtimeByNodeId.get(targetNodeId) ?? null
    if (!runtime) {
      return null
    }

    const hostAttachedToWindow = runtime.hostView
      ? win.contentView.children.includes(runtime.hostView)
      : false
    const hostVisible = runtime.hostView ? runtime.hostView.getVisible() : false
    const hostBounds = runtime.hostView ? runtime.hostView.getBounds() : null
    if (!runtime.view || runtime.view.webContents.isDestroyed()) {
      return runtime
        ? {
            hostAttachedToWindow,
            hostVisible,
            lifecycle: runtime.lifecycle,
            viewBounds: runtime.bounds,
            hostBounds,
            zoomFactor: null,
            innerWidth: null,
            hasSnapshot:
              typeof runtime.snapshotDataUrl === 'string' && runtime.snapshotDataUrl.length > 0,
          }
        : null
    }

    const innerWidth = await runtime.view.webContents.executeJavaScript('window.innerWidth')
    return {
      hostAttachedToWindow,
      hostVisible,
      lifecycle: runtime.lifecycle,
      viewBounds: runtime.view.getBounds(),
      hostBounds,
      zoomFactor: runtime.view.webContents.getZoomFactor(),
      innerWidth: typeof innerWidth === 'number' ? innerWidth : null,
      hasSnapshot:
        typeof runtime.snapshotDataUrl === 'string' && runtime.snapshotDataUrl.length > 0,
    }
  }, nodeId)
}

export async function focusWebsitePage(
  electronApp: ElectronApplication,
  nodeId: string,
): Promise<void> {
  await electronApp.evaluate(({ BrowserWindow }, targetNodeId) => {
    const manager = BrowserWindow.getAllWindows()[0].__opencoveWebsiteWindowManager
    manager.runtimeByNodeId.get(targetNodeId)!.view!.webContents.focus()
  }, nodeId)
}

/**
 * Whether the app window gets the keyboard of the machine. macOS gives it to the active app only,
 * and an E2E never takes it from the person at a Mac, so there this activates the app on CI alone.
 */
export async function takeKeyboard(electronApp: ElectronApplication): Promise<boolean> {
  if (process.platform !== 'darwin') {
    return true
  }
  if (process.env.CI) {
    await electronApp.evaluate(({ app, BrowserWindow }) => {
      app.focus({ steal: true })
      BrowserWindow.getAllWindows()[0].focus()
    })
  }
  for (const deadline = Date.now() + 5_000; Date.now() < deadline; ) {
    if (await electronApp.evaluate(e => e.BrowserWindow.getAllWindows()[0].isFocused())) {
      return true
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return false
}

/** Which contents receive real key presses: 'canvas', the node id of a page, or null for none. */
export async function readKeyboardOwner(electronApp: ElectronApplication): Promise<string | null> {
  return await electronApp.evaluate(({ BrowserWindow, webContents }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const focused = webContents.getFocusedWebContents()
    if (!focused) {
      return null
    }
    if (focused === win.webContents) {
      return 'canvas'
    }
    for (const [nodeId, runtime] of win.__opencoveWebsiteWindowManager.runtimeByNodeId) {
      if (runtime.view?.webContents === focused) {
        return nodeId
      }
    }
    return 'unknown'
  })
}

/** The close shortcut as the page of a website window gets it from the keyboard. */
export async function pressCloseShortcutInPage(
  electronApp: ElectronApplication,
  nodeId: string,
): Promise<void> {
  await electronApp.evaluate(({ BrowserWindow }, targetNodeId) => {
    const manager = BrowserWindow.getAllWindows()[0].__opencoveWebsiteWindowManager
    const contents = manager.runtimeByNodeId.get(targetNodeId)!.view!.webContents
    const modifiers: ('meta' | 'control')[] = [process.platform === 'darwin' ? 'meta' : 'control']
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'w', modifiers })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'w', modifiers })
  }, nodeId)
}

export async function enableWebsiteWindowPolicy(window: Page): Promise<void> {
  await window.evaluate(async policy => {
    const api = window.opencoveApi?.websiteWindow
    if (!api || typeof api.configurePolicy !== 'function') {
      throw new Error('Website window API unavailable')
    }

    await api.configurePolicy({ policy })
  }, WEBSITE_WINDOW_TEST_POLICY)
}

export async function closeWebsiteTestServer(server: Server): Promise<void> {
  if (!server.listening) {
    return
  }

  try {
    ;(server as unknown as { closeIdleConnections?: () => void }).closeIdleConnections?.()
    ;(server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.()
  } catch {
    // Best-effort: the server should still close once Electron tears down its sockets.
  }

  try {
    server.close()
  } catch {
    return
  }

  await Promise.race([
    once(server, 'close').then(() => undefined),
    new Promise<void>(resolve => {
      setTimeout(resolve, 2_000)
    }),
  ])
}
