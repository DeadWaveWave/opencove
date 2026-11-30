import { describe, expect, it, vi } from 'vitest'

type Listener = (...args: unknown[]) => void

function createMockApp() {
  const listeners = new Map<string, Listener[]>()
  let startup = Promise.resolve()

  return {
    isPackaged: false,
    requestSingleInstanceLock: vi.fn(() => true),
    exit: vi.fn(),
    whenReady: vi.fn(() => ({
      then: (start: () => Promise<void>) => {
        startup = Promise.resolve().then(start)
        // Awaited by the test; prevent an unhandled rejection before import completes.
        void startup.catch(() => undefined)
        return startup
      },
    })),
    waitForStartup: () => startup,
    getPath: vi.fn((_name: string) => '/tmp/opencove-test-userdata'),
    setPath: vi.fn(),
    commandLine: {
      appendSwitch: vi.fn(),
    },
    on: vi.fn((event: string, listener: Listener) => {
      const existing = listeners.get(event) ?? []
      existing.push(listener)
      listeners.set(event, existing)
      return undefined
    }),
    emit(event: string, ...args: unknown[]) {
      const handlers = listeners.get(event) ?? []
      handlers.forEach(handler => handler(...args))
    },
    quit: vi.fn(),
  }
}

async function withProcessEnv(
  nextEnv: Record<string, string | undefined>,
  run: () => Promise<void>,
): Promise<void> {
  const previousEnv: Record<string, string | undefined> = {}

  for (const [key, value] of Object.entries(nextEnv)) {
    previousEnv[key] = process.env[key]
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }

  try {
    await run()
  } finally {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  }
}

function createBrowserWindowMock() {
  class BrowserWindow {
    public static windows: BrowserWindow[] = []
    public static constructorOptions: Array<Record<string, unknown>> = []

    private readonly listeners = new Map<string, Listener[]>()

    public static getAllWindows(): BrowserWindow[] {
      return BrowserWindow.windows
    }

    public webContents = {
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
    }

    public show = vi.fn()
    public showInactive = vi.fn()
    public setPosition = vi.fn()
    public contentSize: [number, number] = [0, 0]
    public contentSizeAtLoad: [number, number] | undefined
    public setContentSize = vi.fn((width: number, height: number) => {
      this.contentSize = [width, height]
    })

    public constructor(options: Record<string, unknown> = {}) {
      BrowserWindow.windows.push(this)
      BrowserWindow.constructorOptions.push(options)
      // Electron 41.7.2 centers Windows/Linux windows within the display work area.
      // Constructor dimensions alone no longer guarantee the requested test surface.
      this.contentSize = [
        Math.min(Number(options['width']), 1024),
        Math.min(Number(options['height']), 728),
      ]
    }

    public on(event: string, listener: Listener): void {
      const existing = this.listeners.get(event) ?? []
      existing.push(listener)
      this.listeners.set(event, existing)
    }

    public emit(event: string, ...args: unknown[]): void {
      const handlers = this.listeners.get(event) ?? []
      handlers.forEach(handler => handler(...args))
    }

    public loadURL(): void {
      this.contentSizeAtLoad = [...this.contentSize]
    }
    public loadFile(): void {
      this.contentSizeAtLoad = [...this.contentSize]
    }
  }

  return BrowserWindow
}

function mockMainIndexDependencies(params: {
  app: ReturnType<typeof createMockApp>
  dispose: ReturnType<typeof vi.fn>
  BrowserWindow: ReturnType<typeof createBrowserWindowMock>
}) {
  vi.doMock('electron', () => ({
    app: params.app,
    shell: {
      openExternal: vi.fn(),
    },
    BrowserWindow: params.BrowserWindow,
    webContents: { getAllWebContents: () => [] },
    Menu: {
      setApplicationMenu: vi.fn(),
      buildFromTemplate: vi.fn(template => template),
    },
    nativeImage: {
      createFromPath: vi.fn(() => ({})),
    },
  }))

  vi.doMock('@electron-toolkit/utils', () => ({
    electronApp: {
      setAppUserModelId: vi.fn(),
    },
    optimizer: {
      watchWindowShortcuts: vi.fn(),
    },
    is: {
      dev: false,
    },
  }))

  vi.doMock('../../../src/app/main/ipc/registerIpcHandlers', () => ({
    registerIpcHandlers: () => ({ dispose: params.dispose }),
  }))

  vi.doMock('../../../src/contexts/terminal/presentation/main-ipc/runtime', () => ({
    createPtyRuntime: () => ({
      dispose: vi.fn(),
    }),
  }))

  vi.doMock('../../../src/app/main/worker/localWorkerManager', () => ({
    beginLocalWorkerShutdown: vi.fn(),
    hasOwnedLocalWorkerProcess: () => false,
    startLocalWorker: vi.fn(async () => ({ status: 'stopped', connection: null })),
    stopOwnedLocalWorker: vi.fn(async () => true),
  }))

  vi.doMock('../../../src/app/main/worker/resolveHomeWorkerEndpoint', () => ({
    resolveHomeWorkerEndpoint: vi.fn(async () => ({
      effectiveMode: 'local',
      config: null,
      diagnostics: [],
    })),
  }))

  vi.doMock('../../../src/app/main/worker/homeWorkerEndpointResolver', () => ({
    createHomeWorkerEndpointResolver: vi.fn(() => async () => ({
      hostname: '127.0.0.1',
      port: 43123,
      token: 'test-token',
    })),
  }))

  vi.doMock(
    '../../../src/contexts/agent/infrastructure/cleanupLegacyManagedHooksAtStartup',
    () => ({
      cleanupLegacyManagedHooksAtStartup: vi.fn(async () => ({
        removedCount: 0,
        failures: [],
      })),
      reportLegacyManagedHookCleanupFailures: vi.fn(),
    }),
  )
}

async function importMainIndex(app: ReturnType<typeof createMockApp>): Promise<void> {
  await import('../../../src/app/main/index')
  await app.waitForStartup()
}

describe('main process lifecycle window modes', () => {
  it('shows window without focusing during E2E no-focus mode', async () => {
    await withProcessEnv(
      {
        OPENCOVE_E2E_NO_FOCUS: '1',
        OPENCOVE_E2E_WINDOW_MODE: undefined,
        NODE_ENV: 'test',
      },
      async () => {
        vi.resetModules()

        const app = createMockApp()
        const dispose = vi.fn()
        const BrowserWindow = createBrowserWindowMock()
        mockMainIndexDependencies({ app, dispose, BrowserWindow })

        await importMainIndex(app)

        const mainWindow = BrowserWindow.windows[0]
        expect(mainWindow).toBeDefined()
        mainWindow.emit('ready-to-show')

        expect(mainWindow.showInactive).toHaveBeenCalledTimes(1)
        expect(mainWindow.show).not.toHaveBeenCalled()

        const firstWindowOptions = BrowserWindow.constructorOptions[0]
        expect(mainWindow.contentSizeAtLoad).toEqual([1440, 900])
        expect(mainWindow.contentSize).toEqual([1440, 900])
        expect(firstWindowOptions['enableLargerThanScreen']).toBe(true)
        const webPreferences = firstWindowOptions['webPreferences'] as {
          backgroundThrottling?: boolean
        }
        expect(webPreferences.backgroundThrottling).toBe(false)

        app.emit('before-quit')
        expect(dispose).not.toHaveBeenCalled()

        app.emit('will-quit')
        expect(dispose).toHaveBeenCalledTimes(1)
      },
    )
  })

  it('does not focus window when OPENCOVE_E2E_WINDOW_MODE=normal during tests', async () => {
    await withProcessEnv(
      {
        OPENCOVE_E2E_NO_FOCUS: undefined,
        OPENCOVE_E2E_WINDOW_MODE: 'normal',
        NODE_ENV: 'test',
      },
      async () => {
        vi.resetModules()

        const app = createMockApp()
        const dispose = vi.fn()
        const BrowserWindow = createBrowserWindowMock()
        mockMainIndexDependencies({ app, dispose, BrowserWindow })

        await importMainIndex(app)

        const mainWindow = BrowserWindow.windows[0]
        expect(mainWindow).toBeDefined()
        mainWindow.emit('ready-to-show')

        expect(mainWindow.showInactive).toHaveBeenCalledTimes(1)
        expect(mainWindow.show).not.toHaveBeenCalled()

        const firstWindowOptions = BrowserWindow.constructorOptions[0]
        expect(mainWindow.contentSizeAtLoad).toEqual([1440, 900])
        expect(mainWindow.contentSize).toEqual([1440, 900])
        expect(firstWindowOptions['enableLargerThanScreen']).toBe(true)

        app.emit('before-quit')
        expect(dispose).not.toHaveBeenCalled()

        app.emit('will-quit')
        expect(dispose).toHaveBeenCalledTimes(1)
      },
    )
  })

  it('keeps E2E window hidden for visual regression mode', async () => {
    await withProcessEnv(
      {
        OPENCOVE_E2E_NO_FOCUS: undefined,
        OPENCOVE_E2E_WINDOW_MODE: 'hidden',
        NODE_ENV: 'test',
      },
      async () => {
        vi.resetModules()

        const app = createMockApp()
        const dispose = vi.fn()
        const BrowserWindow = createBrowserWindowMock()
        mockMainIndexDependencies({ app, dispose, BrowserWindow })

        await importMainIndex(app)

        const mainWindow = BrowserWindow.windows[0]
        expect(mainWindow).toBeDefined()
        mainWindow.emit('ready-to-show')

        expect(mainWindow.show).not.toHaveBeenCalled()
        expect(mainWindow.showInactive).not.toHaveBeenCalled()

        const firstWindowOptions = BrowserWindow.constructorOptions[0]
        expect(mainWindow.contentSizeAtLoad).toEqual([1440, 900])
        expect(mainWindow.contentSize).toEqual([1440, 900])
        expect(firstWindowOptions['enableLargerThanScreen']).toBe(true)
        expect(firstWindowOptions['paintWhenInitiallyHidden']).toBe(true)

        const webPreferences = firstWindowOptions['webPreferences'] as {
          backgroundThrottling?: boolean
        }
        expect(webPreferences.backgroundThrottling).toBe(false)

        app.emit('before-quit')
        expect(dispose).not.toHaveBeenCalled()

        app.emit('will-quit')
        expect(dispose).toHaveBeenCalledTimes(1)
      },
    )
  })

  it('shows E2E window in offscreen inactive mode', async () => {
    await withProcessEnv(
      {
        OPENCOVE_E2E_NO_FOCUS: undefined,
        OPENCOVE_E2E_WINDOW_MODE: 'offscreen',
        NODE_ENV: 'test',
      },
      async () => {
        vi.resetModules()

        const app = createMockApp()
        const dispose = vi.fn()
        const BrowserWindow = createBrowserWindowMock()
        mockMainIndexDependencies({ app, dispose, BrowserWindow })

        await importMainIndex(app)

        const mainWindow = BrowserWindow.windows[0]
        expect(mainWindow).toBeDefined()
        mainWindow.emit('ready-to-show')

        expect(mainWindow.showInactive).toHaveBeenCalledTimes(1)
        expect(mainWindow.show).not.toHaveBeenCalled()
        expect(mainWindow.setPosition).toHaveBeenCalledWith(-50000, -50000, false)

        const firstWindowOptions = BrowserWindow.constructorOptions[0]
        expect(mainWindow.contentSizeAtLoad).toEqual([1440, 900])
        expect(mainWindow.contentSize).toEqual([1440, 900])
        expect(firstWindowOptions['enableLargerThanScreen']).toBe(true)
        expect(firstWindowOptions['x']).toBe(-50000)
        expect(firstWindowOptions['y']).toBe(-50000)
        expect(firstWindowOptions['paintWhenInitiallyHidden']).toBeUndefined()

        const webPreferences = firstWindowOptions['webPreferences'] as {
          backgroundThrottling?: boolean
        }
        expect(webPreferences.backgroundThrottling).toBe(false)

        app.emit('before-quit')
        expect(dispose).not.toHaveBeenCalled()

        app.emit('will-quit')
        expect(dispose).toHaveBeenCalledTimes(1)
      },
    )
  })

  it('preserves native display sizing outside E2E', async () => {
    await withProcessEnv(
      {
        OPENCOVE_E2E_NO_FOCUS: undefined,
        OPENCOVE_E2E_WINDOW_MODE: undefined,
        NODE_ENV: 'production',
      },
      async () => {
        vi.resetModules()
        const app = createMockApp()
        const BrowserWindow = createBrowserWindowMock()
        mockMainIndexDependencies({ app, dispose: vi.fn(), BrowserWindow })
        await importMainIndex(app)

        const mainWindow = BrowserWindow.windows[0]
        mainWindow.emit('ready-to-show')
        expect(mainWindow.contentSizeAtLoad).toEqual([1024, 728])
        expect(mainWindow.setContentSize).not.toHaveBeenCalled()
        expect(mainWindow.show).toHaveBeenCalledTimes(1)
      },
    )
  })
})
