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
  }
}

describe('main process Wayland IME flags', () => {
  it('enables the Chromium Wayland IME switch on Linux Wayland sessions', async () => {
    vi.resetModules()

    const previousNodeEnv = process.env['NODE_ENV']
    const previousSessionType = process.env['XDG_SESSION_TYPE']
    const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')

    process.env['NODE_ENV'] = 'production'
    process.env['XDG_SESSION_TYPE'] = 'wayland'
    Object.defineProperty(process, 'platform', {
      value: 'linux',
    })

    try {
      const app = createMockApp()
      const dispose = vi.fn()

      class BrowserWindow {
        public static windows: BrowserWindow[] = []

        public static getAllWindows(): BrowserWindow[] {
          return BrowserWindow.windows
        }

        public webContents = {
          setWindowOpenHandler: vi.fn(),
          on: vi.fn(),
        }

        public constructor() {
          BrowserWindow.windows.push(this)
        }

        public on(): void {}
        public show(): void {}
        public setContentSize(): void {}
        public showInactive(): void {}
        public loadURL(): void {}
        public loadFile(): void {}
      }

      vi.doMock('electron', () => ({
        app,
        shell: {
          openExternal: vi.fn(),
        },
        BrowserWindow,
        webContents: { getAllWebContents: () => [] },
        nativeImage: {
          createFromPath: vi.fn(() => ({})),
        },
        Menu: {
          setApplicationMenu: vi.fn(),
          buildFromTemplate: vi.fn(template => template),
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

      // First-run configuration creation takes the profile owner lock, a native SQLite handle.
      vi.doMock('../../../src/app/main/worker/profileOwnerGate', () => ({
        withProfileOwnerLock: async (_path: string, operation: () => Promise<unknown>) => ({
          status: 'acquired',
          value: await operation(),
        }),
      }))

      vi.doMock('../../../src/app/main/ipc/registerIpcHandlers', () => ({
        registerIpcHandlers: () => ({ dispose }),
      }))

      vi.doMock('../../../src/contexts/terminal/presentation/main-ipc/runtime', () => ({
        createPtyRuntime: () => ({
          dispose: vi.fn(),
        }),
      }))

      vi.doMock('../../../src/app/main/worker/localWorkerManager', () => ({
        hasOwnedLocalWorkerProcess: () => false,
        startLocalWorker: vi.fn(async () => ({
          status: 'running',
          connection: { hostname: '127.0.0.1', port: 1, token: 'token' },
        })),
        stopOwnedLocalWorker: vi.fn(async () => true),
      }))

      await import('../../../src/app/main/index')
      await app.waitForStartup()
      expect(app.exit).not.toHaveBeenCalled()

      expect(app.commandLine.appendSwitch).toHaveBeenCalledWith('enable-wayland-ime')
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env['NODE_ENV']
      } else {
        process.env['NODE_ENV'] = previousNodeEnv
      }

      if (previousSessionType === undefined) {
        delete process.env['XDG_SESSION_TYPE']
      } else {
        process.env['XDG_SESSION_TYPE'] = previousSessionType
      }

      if (platformDescriptor) {
        Object.defineProperty(process, 'platform', platformDescriptor)
      }
    }
  }, 15_000)
})
