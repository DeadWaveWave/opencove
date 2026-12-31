import { repairLegacyCliLaunchers } from './cli/cliPathInstaller'
import { app, shell, BrowserWindow, nativeImage, Menu } from 'electron'
import { join } from 'path'
import { homedir } from 'node:os'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { hydrateCliEnvironmentForAppLaunch } from '../../platform/os/CliEnvironment'
import { registerIpcHandlers } from './ipc/registerIpcHandlers'
import {
  configureAppCommandLine,
  configureAppUserDataPath,
  isTruthyEnv,
  resolveE2EWindowMode,
} from './appRuntimeConfig'
import { enforceSingleInstance } from './singleInstance'
import { setRuntimeIconTestState } from './iconTestHarness'
import { installSystemNotificationTestHarness } from '../../contexts/system/presentation/main-ipc/systemNotifications'
import { boundDockIconImage, resolveRuntimeIconPath } from './runtimeIcon'
import { resolveTitleBarOverlay } from './ipc/registerWindowChromeIpcHandlers'
import { createApprovedWorkspaceStore } from '../../contexts/workspace/infrastructure/approval/ApprovedWorkspaceStore'
import { resolveHomeWorkerEndpoint } from './worker/resolveHomeWorkerEndpoint'
import { createHomeWorkerEndpointResolver } from './worker/homeWorkerEndpointResolver'
import {
  beginLocalWorkerShutdown,
  hasOwnedLocalWorkerProcess,
  stopOwnedLocalWorker,
} from './worker/localWorkerManager'
import { createMainRuntimeDiagnosticsLogger, startTestCrashReporter } from './runtimeDiagnostics'
import { createRendererFailureContext, getProcessFailureContext } from './processFailureDiagnostics'
import { scheduleRendererRecovery } from './rendererCrashRecovery'
import { registerQuickPhrasesContextMenu } from './contextMenu/registerQuickPhrasesContextMenu'
import { registerQuitCoordinator } from './quitCoordinator'
import { registerApplicationShortcuts } from './applicationShortcuts'
import { findWebsiteWindowNodeIdAcrossManagers } from './websiteWindow/websiteWindowManagerRegistry'
import { broadcastWindowFullScreen } from './ipc/windowFullScreen'
import { broadcastWindowFocus } from './ipc/windowFocus'
import {
  isAllowedNavigationTarget,
  resolveDevRendererOrigin,
  shouldOpenUrlExternally,
} from './navigationGuards'
import { requestRendererPersistFlush } from './rendererPersistFlush'
import {
  cleanupLegacyManagedHooksAtStartup,
  reportLegacyManagedHookCleanupFailures,
} from '../../contexts/agent/infrastructure/cleanupLegacyManagedHooksAtStartup'
import { stripParentAgentSessionEnv } from '../../shared/runtime/stripParentAgentSessionEnv'
import { surviveLostOutputReader } from '../../shared/runtime/lostOutputReader'
import { createDesktopStartup } from './startup/desktopStartup'
import { createDesktopStartupHost } from './startup/desktopStartupHost'

surviveLostOutputReader()

let isAppQuitInProgress = false
let ipcDisposable: ReturnType<typeof registerIpcHandlers> | null = null

// Before every statement that can fail.
const desktopStartup = createDesktopStartup(
  createDesktopStartupHost({ isQuitting: () => isAppQuitInProgress, abandonStart }),
)
stripParentAgentSessionEnv(process.env)

function disconnectRuntimeClients(): void | Promise<void> {
  const disposable = ipcDisposable
  ipcDisposable = null
  return disposable?.dispose()
}

async function abandonStart(): Promise<void> {
  beginLocalWorkerShutdown()
  BrowserWindow.getAllWindows().forEach(window => window.destroy())
  const workerStopped = stopOwnedLocalWorker()
  // The clients end with this process in any case, so nothing waits for them.
  void Promise.resolve()
    .then(disconnectRuntimeClients)
    .catch(() => undefined)
  await workerStopped
}

let workerEndpointResolverForContextMenu: ReturnType<
  typeof createHomeWorkerEndpointResolver
> | null = null
const OPENCOVE_APP_USER_MODEL_ID = 'dev.deadwave.opencove'
const OPENCOVE_DEV_APP_USER_MODEL_ID = 'dev.deadwave.opencove.dev'
const WINDOW_CLOSE_PERSIST_FLUSH_TIMEOUT_MS = 1_500
const closingWindows = new Set<BrowserWindow>()
let pendingWindowActivation = false

function activateMainWindow(): void {
  if (isAppQuitInProgress) {
    pendingWindowActivation = false
    return
  }

  const windows = BrowserWindow.getAllWindows()
  // A closing window still belongs to Electron until `closed`. Preserve the Dock
  // request across both the persistence flush and native teardown, without loading
  // a replacement renderer against state that the old renderer is still flushing.
  pendingWindowActivation =
    windows.length > 0 && windows.every(window => closingWindows.has(window))
  if (windows.length === 0) {
    createWindow()
  }
}

// A second launch on this profile only brings the first window forward; E2E modes never steal focus.
function focusPrimaryWindow(): void {
  if (isAppQuitInProgress) {
    return
  }
  // Before the start is over, the first window is about to appear. After a failed start no window
  // can work, and the dialog is what the user is looking for.
  if (desktopStartup.phase() !== 'running') {
    desktopStartup.showFailureAgain()
    return
  }

  activateMainWindow()
  const window = BrowserWindow.getAllWindows().find(candidate => !candidate.isDestroyed())
  if (!window) {
    return
  }

  if (window.isMinimized()) {
    window.restore()
  }

  if (resolveE2EWindowMode() === 'normal') {
    window.show()
    window.focus()
  }
}

app.commandLine.appendSwitch('force-color-profile', 'srgb')

if (process.env['NODE_ENV'] === 'test') {
  // GitHub Actions macOS runners often treat the Electron window as occluded/backgrounded even in
  // "normal" mode, which can pause rAF/timers and break pointer-driven E2E interactions.
  // These Chromium switches keep the renderer responsive in such environments.
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
}

app.on('before-quit', () => {
  isAppQuitInProgress = true
  beginLocalWorkerShutdown()
})

configureAppCommandLine()
configureAppUserDataPath()
// After the profile is chosen (the lock is keyed on userData) and before any start-up work runs.
const isPrimaryInstance = enforceSingleInstance(app, focusPrimaryWindow)
startTestCrashReporter()

const E2E_OFFSCREEN_COORDINATE = -50_000
const mainWindowRuntimeLogger = createMainRuntimeDiagnosticsLogger('main-window')
const mainAppRuntimeLogger = createMainRuntimeDiagnosticsLogger('main-app')

// Register before ready so early GPU/utility failures are retained too.
app.on('child-process-gone', (_event, details) => {
  mainAppRuntimeLogger.error('child-process-gone', 'Child process gone.', {
    ...getProcessFailureContext(),
    ...details,
  })
})

function createWindow(): void {
  const devOrigin = is.dev ? resolveDevRendererOrigin() : null
  const rendererRootDir = join(__dirname, '../renderer')
  const e2eWindowMode = resolveE2EWindowMode()
  const isTestEnv = process.env['NODE_ENV'] === 'test'
  // In CI the window may not be considered foreground even in "normal" mode.
  // Disable background throttling for all test runs to keep rAF/timers deterministic.
  const keepRendererActiveInBackground = e2eWindowMode !== 'normal' || isTestEnv
  const keepRendererActiveWhenHidden = e2eWindowMode === 'hidden'
  const placeWindowOffscreen = e2eWindowMode === 'offscreen'
  const disableRendererSandboxForTests =
    isTestEnv && !isTruthyEnv(process.env['OPENCOVE_E2E_FORCE_RENDERER_SANDBOX'])
  const runtimeIconPath = resolveRuntimeIconPath()
  if (isTestEnv) {
    setRuntimeIconTestState(runtimeIconPath)
    installSystemNotificationTestHarness()
  }
  const initialWidth = isTestEnv ? 1440 : 1200
  const initialHeight = isTestEnv ? 900 : 800

  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    show: false,
    ...(isTestEnv
      ? {
          useContentSize: true,
          // macOS requires this to allow the fixed E2E surface beyond the display bounds.
          enableLargerThanScreen: true,
        }
      : {}),
    ...(keepRendererActiveWhenHidden ? { paintWhenInitiallyHidden: true } : {}),
    ...(placeWindowOffscreen ? { x: E2E_OFFSCREEN_COORDINATE, y: E2E_OFFSCREEN_COORDINATE } : {}),
    autoHideMenuBar: true,
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' } : {}),
    ...(process.platform === 'win32'
      ? {
          titleBarStyle: 'hidden',
          titleBarOverlay: resolveTitleBarOverlay('dark'),
        }
      : {}),
    ...(runtimeIconPath ? { icon: runtimeIconPath } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      additionalArguments: [`--opencove-main-process-pid=${process.pid}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: !disableRendererSandboxForTests,
      ...(keepRendererActiveInBackground ? { backgroundThrottling: false } : {}),
    },
  })

  if (isTestEnv) {
    // Electron 41.7.2+ centers Windows/Linux windows by clamping to the display work area
    // (electron/electron#51919). Restore the E2E content size after construction, before load.
    mainWindow.setContentSize(initialWidth, initialHeight)
  }

  const rendererFailureContext = createRendererFailureContext(mainWindow)
  const disposeApplicationShortcuts = registerApplicationShortcuts(mainWindow, {
    resolveWebsiteNodeId: findWebsiteWindowNodeIdAcrossManagers,
  })
  broadcastWindowFullScreen(mainWindow)
  broadcastWindowFocus(mainWindow)
  const quickPhrasesContextMenuDisposable = registerQuickPhrasesContextMenu({
    window: mainWindow,
    userDataPath: app.getPath('userData'),
    workerEndpointResolver: workerEndpointResolverForContextMenu,
  })
  mainWindow.on('close', event => {
    if (closingWindows.has(mainWindow) || isAppQuitInProgress || mainWindow.isDestroyed()) {
      return
    }

    if (!event || typeof event.preventDefault !== 'function') {
      return
    }

    event.preventDefault()
    closingWindows.add(mainWindow)

    void requestRendererPersistFlush(mainWindow.webContents, WINDOW_CLOSE_PERSIST_FLUSH_TIMEOUT_MS)
      .catch(() => undefined)
      .finally(() => {
        if (mainWindow.isDestroyed()) {
          return
        }

        mainWindow.close()
      })
  })
  mainWindow.on('closed', () => {
    closingWindows.delete(mainWindow)
    disposeApplicationShortcuts()
    quickPhrasesContextMenuDisposable.dispose()
    if (pendingWindowActivation) {
      activateMainWindow()
    }
  })

  const showWindow = (): void => {
    if (e2eWindowMode === 'hidden') {
      return
    }

    if (e2eWindowMode === 'offscreen') {
      mainWindow.setPosition(E2E_OFFSCREEN_COORDINATE, E2E_OFFSCREEN_COORDINATE, false)
      mainWindow.showInactive()
      return
    }

    if (e2eWindowMode === 'inactive') {
      mainWindow.showInactive()
      return
    }

    mainWindow.show()
  }

  mainWindow.on('ready-to-show', () => {
    showWindow()
  })

  // 兜底：Electron #42409 - titleBarOverlay + show:false 时 ready-to-show 在 Windows 上可能不触发
  const useReadyToShowFallback = process.platform === 'win32' && e2eWindowMode === 'normal'
  if (useReadyToShowFallback) {
    const READY_TO_SHOW_FALLBACK_MS = 2000
    const fallbackTimer = setTimeout(() => {
      if (!mainWindow.isDestroyed() && !mainWindow.isVisible()) {
        showWindow()
      }
    }, READY_TO_SHOW_FALLBACK_MS)
    const clearFallback = (): void => clearTimeout(fallbackTimer)
    mainWindow.once('ready-to-show', clearFallback)
    mainWindow.once('closed', clearFallback)
  }

  // ── Crash recovery: reload the renderer on crash or GPU failure ──
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    mainWindowRuntimeLogger.error('render-process-gone', 'Renderer process gone.', {
      ...rendererFailureContext(),
      reason: details.reason,
      exitCode: details.exitCode,
    })
    scheduleRendererRecovery(
      mainWindow,
      () => !isAppQuitInProgress && !closingWindows.has(mainWindow),
    )
  })

  mainWindow.on('unresponsive', () => {
    mainWindowRuntimeLogger.error('window-unresponsive', 'Window became unresponsive.')
  })

  mainWindow.on('responsive', () => {
    mainWindowRuntimeLogger.info('window-responsive', 'Window became responsive again.')
  })

  mainWindow.webContents.setWindowOpenHandler(details => {
    if (shouldOpenUrlExternally(details.url)) {
      void shell.openExternal(details.url)
    }
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAllowedNavigationTarget(url, devOrigin, rendererRootDir)) {
      return
    }

    event.preventDefault()

    if (shouldOpenUrlExternally(url)) {
      void shell.openExternal(url)
    }
  })

  // Prevent pinch-to-zoom from applying page zoom on the main window.
  // Page zoom changes webContents.zoomFactor, which breaks native WebContentsView
  // positioning: getBoundingClientRect() returns layout-viewport CSS px (unaffected
  // by page zoom), but Electron's setBounds() uses window logical px. When zoom ≠ 1
  // these coordinate spaces diverge, causing website nodes to render at wrong positions.
  if (typeof mainWindow.webContents.setVisualZoomLevelLimits === 'function') {
    void mainWindow.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined)
  }

  // Load renderer URL (dev server in dev, local HTML in prod).
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function resolveAppUserModelId(): string {
  return app.isPackaged === false ? OPENCOVE_DEV_APP_USER_MODEL_ID : OPENCOVE_APP_USER_MODEL_ID
}

// Electron ready: create browser windows & IPC.
async function startDesktop(): Promise<void> {
  // @compat legacy-cli-launchers
  // Best effort and non-blocking: launcher migration must never delay or break startup.
  void repairLegacyCliLaunchers().catch(() => undefined)
  await hydrateCliEnvironmentForAppLaunch(app.isPackaged === true)
  // @compat legacy-managed-agent-hooks
  reportLegacyManagedHookCleanupFailures(await cleanupLegacyManagedHooksAtStartup(homedir()))

  // Set app user model id for windows
  electronApp.setAppUserModelId(resolveAppUserModelId())

  // Custom macOS menu: zoom roles (resetZoom/zoomIn/zoomOut) are intentionally omitted.
  // Those roles call webContents.setZoomLevel() on the main window, which changes the
  // page zoom factor. Page zoom breaks native WebContentsView positioning (same coordinate
  // mismatch as visual zoom — see setVisualZoomLevelLimits comment above). Canvas zoom
  // is handled by the renderer's trackpad/wheel gesture handlers instead.
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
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
      ]),
    )
  }

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window, { zoom: true, escToCloseWindow: false })
  })

  const runtimeIconPath = resolveRuntimeIconPath()
  if (process.platform === 'darwin' && runtimeIconPath) {
    app.dock?.setIcon(boundDockIconImage(nativeImage.createFromPath(runtimeIconPath)))
  }

  if (isTruthyEnv(process.env['OPENCOVE_PTY_HOST_POC'])) {
    void (async () => {
      try {
        const { runPtyHostUtilityProcessPoc } = await import('../../platform/process/ptyHost/poc')
        await runPtyHostUtilityProcessPoc()
        app.exit(0)
      } catch (error) {
        const detail = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error'
        process.stderr.write(`[opencove] pty-host PoC failed: ${detail}\n`)
        app.exit(1)
      }
    })()
    return
  }

  if (isTruthyEnv(process.env['OPENCOVE_PTY_HOST_STRESS'])) {
    void (async () => {
      try {
        const { runPtyHostStressTest } = await import('../../platform/process/ptyHost/stress')
        await runPtyHostStressTest()
        app.exit(0)
      } catch (error) {
        const detail = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error'
        process.stderr.write(`[opencove] pty-host stress failed: ${detail}\n`)
        app.exit(1)
      }
    })()
    return
  }

  const approvedWorkspaces = createApprovedWorkspaceStore()

  const homeWorker = await resolveHomeWorkerEndpoint({
    allowConfig: process.env.NODE_ENV !== 'test',
    allowStandaloneMode: false,
    allowRemoteMode: app.isPackaged === false,
  })
  for (const message of homeWorker.diagnostics) {
    process.stderr.write(`[opencove] ${message}\n`)
  }

  const workerEndpointResolver =
    homeWorker.effectiveMode !== 'standalone'
      ? createHomeWorkerEndpointResolver({
          userDataPath: app.getPath('userData'),
          config: homeWorker.config,
          effectiveMode: homeWorker.effectiveMode,
          initialEndpoint: homeWorker.endpoint,
        })
      : null
  workerEndpointResolverForContextMenu = workerEndpointResolver

  if (!workerEndpointResolver) {
    const detail =
      homeWorker.diagnostics.length > 0
        ? homeWorker.diagnostics.join(' ')
        : 'No worker endpoint was available.'
    throw new Error(`Home Worker is required for Desktop runtime orchestration. ${detail}`)
  }

  ipcDisposable = registerIpcHandlers({
    approvedWorkspaces,
    workerEndpointResolver,
    workerIsLocal: homeWorker.effectiveMode === 'local',
  })

  createWindow()

  app.on('activate', activateMainWindow)
}

void app.whenReady().then(async () => {
  if (!isPrimaryInstance) {
    return
  }

  await desktopStartup.run(startDesktop)
})

// Quit when all windows are closed (tests must exit on macOS, otherwise Playwright can leave Electron running).
app.on('window-all-closed', () => {
  // The dialog about a failed start has no window of its own and must outlive the last one.
  if (desktopStartup.phase() === 'failed') {
    return
  }

  const shouldKeepTestAppAliveAfterWindowClose =
    process.env.NODE_ENV === 'test' &&
    isTruthyEnv(process.env['OPENCOVE_TEST_KEEP_APP_ALIVE_ON_WINDOW_ALL_CLOSED'])

  if (
    !shouldKeepTestAppAliveAfterWindowClose &&
    (process.env.NODE_ENV === 'test' || process.platform !== 'darwin')
  ) {
    app.quit()
  }
})

registerQuitCoordinator({
  hasOwnedLocalWorkerProcess,
  disconnectRuntimeClients,
  stopOwnedLocalWorker,
})

app.on('will-quit', disconnectRuntimeClients)
