import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const userDataPath = mkdtempSync(join(tmpdir(), 'opencove-main-lifecycle-'))
afterAll(() => rmSync(userDataPath, { recursive: true, force: true }))

function readLog(): string {
  const path = join(userDataPath, 'logs', 'runtime-diagnostics.log')
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

type Listener = (...args: unknown[]) => void

function createMockApp() {
  const listeners = new Map<string, Listener[]>()
  let startup: Promise<void> | null = null

  return {
    isPackaged: false,
    requestSingleInstanceLock: vi.fn(() => true),
    exit: vi.fn(),
    isReady: vi.fn(() => true),
    whenReady: vi.fn(() => ({
      then: (start: () => Promise<void>) => {
        const next = Promise.resolve().then(start)
        // Awaited by the test; prevent an unhandled rejection before import completes.
        void next.catch(() => undefined)
        // The start of the app is the first to wait; the dialog about its failure is a later one.
        startup ??= next
        return next
      },
    })),
    waitForStartup: () => startup,
    getPath: vi.fn((_name: string) => userDataPath),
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
    relaunch: vi.fn(),
    focus: vi.fn(),
    getPreferredSystemLanguages: vi.fn(() => ['en-US']),
  }
}

async function createLifecycleHarness(
  options: {
    primary?: boolean
    /** Replaces the start of the Worker; a promise that stays pending keeps the start unfinished. */
    resolveHomeWorker?: () => Promise<unknown>
    systemLanguages?: string[]
    stopOwnedLocalWorker?: () => Promise<boolean>
    loadFile?: () => void
  } = {},
) {
  vi.resetModules()

  const app = createMockApp()
  app.requestSingleInstanceLock.mockReturnValue(options.primary ?? true)
  app.getPreferredSystemLanguages.mockReturnValue(options.systemLanguages ?? ['en-US'])
  const dispose = vi.fn()
  const answers: Array<(answer: { response: number }) => void> = []
  const showMessageBox = vi.fn(
    ({ signal }: { signal: AbortSignal; message: string; detail: string; buttons: string[] }) =>
      new Promise<{ response: number }>(resolve => {
        answers.push(resolve)
        // Electron answers with the cancel button when the app closes the box.
        signal.addEventListener('abort', () => resolve({ response: 2 }))
      }),
  )
  const openPath = vi.fn(async () => '')
  const stopOwnedLocalWorker = vi.fn(options.stopOwnedLocalWorker ?? (async () => true))
  const beginLocalWorkerShutdown = vi.fn()

  class BrowserWindow extends EventEmitter {
    public static windows: BrowserWindow[] = []

    public static getAllWindows(): BrowserWindow[] {
      return BrowserWindow.windows
    }

    public webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: vi.fn(),
      isDestroyed: vi.fn(() => false),
      send: vi.fn(),
    })
    private destroyed = false
    public isDestroyed(): boolean {
      return this.destroyed
    }
    public destroy(): void {
      this.finishClose()
    }
    public close(): void {
      const event = {
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true
        },
      }
      this.emit('close', event)
      if (!event.defaultPrevented) {
        this.webContents.emit('destroyed')
      }
    }
    // Keep native destruction separate from renderer teardown, as Electron does.
    public finishClose(): void {
      this.destroyed = true
      BrowserWindow.windows = BrowserWindow.windows.filter(window => window !== this)
      this.emit('closed')
    }

    public constructor() {
      super()
      BrowserWindow.windows.push(this)
    }

    public minimized = false
    public restore = vi.fn(() => {
      this.minimized = false
    })
    public focus = vi.fn()
    public isMinimized(): boolean {
      return this.minimized
    }
    public show = vi.fn()
    public setContentSize(): void {}
    public loadURL(): void {}
    public loadFile(): void {
      options.loadFile?.()
    }
  }

  vi.doMock('electron', () => ({
    app: { ...app, removeListener: vi.fn() },
    shell: {
      openExternal: vi.fn(),
      openPath,
    },
    dialog: { showMessageBox },
    BrowserWindow,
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
    registerIpcHandlers: () => ({ dispose }),
  }))

  vi.doMock('../../../src/contexts/terminal/presentation/main-ipc/runtime', () => ({
    createPtyRuntime: () => ({
      dispose: vi.fn(),
    }),
  }))

  vi.doMock('../../../src/app/main/worker/localWorkerManager', () => ({
    beginLocalWorkerShutdown,
    hasOwnedLocalWorkerProcess: () => false,
    startLocalWorker: vi.fn(async () => ({ status: 'stopped', connection: null })),
    stopOwnedLocalWorker,
  }))

  vi.doMock('../../../src/app/main/worker/resolveHomeWorkerEndpoint', () => ({
    resolveHomeWorkerEndpoint: vi.fn(
      options.resolveHomeWorker ??
        (async () => ({
          effectiveMode: 'local',
          config: null,
          diagnostics: [],
        })),
    ),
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

  let finishFlush!: () => void
  const flush = vi.fn(
    () =>
      new Promise<void>(resolve => {
        finishFlush = resolve
      }),
  )
  vi.doMock('../../../src/app/main/rendererPersistFlush', () => ({
    requestRendererPersistFlush: flush,
  }))

  await import('../../../src/app/main/index')
  // With a Worker of its own a test looks at a start that is not over.
  if (!options.resolveHomeWorker) {
    await app.waitForStartup()
  }

  return {
    app,
    BrowserWindow,
    dispose,
    flush,
    finishFlush: () => finishFlush(),
    showMessageBox,
    answer: (response: number) => answers.at(-1)?.({ response }),
    openPath,
    stopOwnedLocalWorker,
    beginLocalWorkerShutdown,
  }
}

function failedWorkerStart(): Promise<unknown> {
  return Promise.reject(new Error('/home/person/secret is not a database'))
}

describe('main process lifecycle', () => {
  it('quits on window-all-closed during tests', async () => {
    const { app, dispose } = await createLifecycleHarness()
    app.emit('window-all-closed')

    if (process.env['NODE_ENV'] === 'test' || process.platform !== 'darwin') {
      expect(dispose).not.toHaveBeenCalled()
      expect(app.quit).toHaveBeenCalledTimes(1)
    } else {
      expect(dispose).not.toHaveBeenCalled()
      expect(app.quit).not.toHaveBeenCalled()
    }

    app.emit('before-quit')
    expect(dispose).not.toHaveBeenCalled()

    app.emit('will-quit')
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('skips every start-up step in a second process that did not get the lock', async () => {
    const { app, BrowserWindow } = await createLifecycleHarness({ primary: false })

    expect(app.exit).toHaveBeenCalledExactlyOnceWith(0)
    expect(BrowserWindow.windows).toHaveLength(0)
    app.emit('second-instance')
    expect(BrowserWindow.windows).toHaveLength(0)
  })

  it('restores a minimized window on second-instance without taking focus in E2E modes', async () => {
    const { app, BrowserWindow } = await createLifecycleHarness()
    const window = BrowserWindow.windows[0]
    window.minimized = true

    app.emit('second-instance')

    expect(window.restore).toHaveBeenCalledOnce()
    expect(window.show).not.toHaveBeenCalled()
    expect(window.focus).not.toHaveBeenCalled()
    expect(BrowserWindow.windows).toHaveLength(1)
  })

  it('shows and focuses the window on second-instance outside E2E modes', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    try {
      const { app, BrowserWindow } = await createLifecycleHarness()
      const window = BrowserWindow.windows[0]
      window.show.mockClear()

      app.emit('second-instance')

      expect(window.show).toHaveBeenCalledOnce()
      expect(window.focus).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('creates no window on second-instance before the start has finished', async () => {
    let finishStart!: () => void
    const { app, BrowserWindow } = await createLifecycleHarness({
      resolveHomeWorker: () =>
        new Promise(resolve => {
          finishStart = () =>
            resolve({
              effectiveMode: 'local',
              config: null,
              diagnostics: [],
            })
        }),
    })

    app.isReady.mockReturnValue(false)
    app.emit('second-instance')
    expect(BrowserWindow.windows).toHaveLength(0)

    app.isReady.mockReturnValue(true)
    await vi.waitFor(() => expect(finishStart).toBeTypeOf('function'))
    app.emit('second-instance')
    expect(BrowserWindow.windows).toHaveLength(0)

    finishStart()
    await app.waitForStartup()
    expect(BrowserWindow.windows).toHaveLength(1)
    app.emit('second-instance')
    expect(BrowserWindow.windows).toHaveLength(1)
  })

  it('ends with code 1 and no dialog in test mode when the start fails', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    try {
      const { app, BrowserWindow, showMessageBox, stopOwnedLocalWorker } =
        await createLifecycleHarness({ resolveHomeWorker: failedWorkerStart })
      await app.waitForStartup()

      expect(app.exit).toHaveBeenCalledExactlyOnceWith(1)
      expect(stopOwnedLocalWorker).toHaveBeenCalledOnce()
      expect(showMessageBox).not.toHaveBeenCalled()
      expect(BrowserWindow.windows).toHaveLength(0)
      expect(stderr.mock.calls.map(([line]) => String(line)).join('')).toContain(
        'OpenCove could not start',
      )
    } finally {
      stderr.mockRestore()
    }
  })

  it('calls a start that the user quit ended by the quit, not failed', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    try {
      const logged = readLog().length
      let refuseStart!: (error: unknown) => void
      const { app } = await createLifecycleHarness({
        resolveHomeWorker: () =>
          new Promise((_resolve, reject) => {
            refuseStart = reject
          }),
      })
      await vi.waitFor(() => expect(refuseStart).toBeTypeOf('function'))
      app.emit('before-quit', { preventDefault: () => undefined })
      refuseStart(new Error('The local Worker was not started because OpenCove is quitting.'))
      await app.waitForStartup()

      const lines = readLog().slice(logged).trim().split('\n')
      expect(lines.map(line => JSON.parse(line))).toEqual([
        expect.objectContaining({ level: 'info', event: 'startup-ended-by-quit' }),
      ])
      expect(stderr.mock.calls.join('')).not.toContain('could not start')
    } finally {
      stderr.mockRestore()
    }
  })

  describe('a failed start outside test mode', () => {
    beforeEach(() => {
      vi.stubEnv('NODE_ENV', 'production')
      vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    })
    afterEach(() => {
      vi.unstubAllEnvs()
      vi.restoreAllMocks()
    })

    it('tells the user in the language of the system and never opens a window', async () => {
      const { app, BrowserWindow, showMessageBox, answer } = await createLifecycleHarness({
        resolveHomeWorker: failedWorkerStart,
        systemLanguages: ['zh-Hans-CN'],
      })
      await vi.waitFor(() => expect(showMessageBox).toHaveBeenCalledOnce())
      const [box] = showMessageBox.mock.calls[0]
      expect(box.message).toBe('OpenCove 无法启动')
      expect(box.buttons).toEqual(['重试', '打开日志文件夹', '退出'])
      expect(box.detail).toContain('/home/person/secret is not a database')
      expect(box.detail).toContain('runtime-diagnostics.log')

      app.emit('second-instance')
      await vi.waitFor(() => expect(showMessageBox).toHaveBeenCalledTimes(2))
      expect(box.signal.aborted).toBe(true)
      expect(BrowserWindow.windows).toHaveLength(0)
      expect(app.exit).not.toHaveBeenCalled()

      answer(2)
      await app.waitForStartup()
      expect(app.exit).toHaveBeenCalledExactlyOnceWith(1)
      expect(app.relaunch).not.toHaveBeenCalled()
    })

    it.each([
      ['of this app', dirname(process.execPath), true],
      ['of the app whose terminal started this one', '/tmp/.mount_other', false],
    ])('restarts the AppImage only when it is the one %s', async (_name, appDir, isOwn) => {
      vi.stubEnv('APPIMAGE', '/apps/Some.AppImage')
      vi.stubEnv('APPDIR', appDir)
      const { app, showMessageBox, answer } = await createLifecycleHarness({
        resolveHomeWorker: failedWorkerStart,
      })
      await vi.waitFor(() => expect(showMessageBox).toHaveBeenCalledOnce())
      answer(0)
      await app.waitForStartup()
      expect(app.relaunch).toHaveBeenCalledExactlyOnceWith(
        isOwn ? { execPath: '/apps/Some.AppImage', args: process.argv.slice(1) } : undefined,
      )
    })

    it('restarts only after the Worker of this process has ended', async () => {
      let workerEnded!: () => void
      const { app, showMessageBox, answer } = await createLifecycleHarness({
        resolveHomeWorker: failedWorkerStart,
        stopOwnedLocalWorker: () =>
          new Promise(resolve => {
            workerEnded = () => resolve(true)
          }),
      })
      await vi.waitFor(() => expect(showMessageBox).toHaveBeenCalledOnce())

      answer(0)
      await new Promise(resolve => setImmediate(resolve))
      expect(app.relaunch).not.toHaveBeenCalled()

      workerEnded()
      await app.waitForStartup()
      expect(app.relaunch).toHaveBeenCalledOnce()
      expect(app.exit).toHaveBeenCalledExactlyOnceWith(0)
    })
  })

  describe('a start that fails with its window already there', () => {
    it('ends the window, its connections and every way to a new Worker, but not the dialog', async () => {
      vi.stubEnv('NODE_ENV', 'production')
      vi.spyOn(process.stderr, 'write').mockReturnValue(true)
      try {
        const harness = await createLifecycleHarness({
          // A start that is not over: the harness does not wait for it.
          resolveHomeWorker: async () => ({
            effectiveMode: 'local',
            config: null,
            diagnostics: [],
          }),
          loadFile: () => {
            throw new Error('no renderer')
          },
        })
        const { app, BrowserWindow, showMessageBox } = harness
        await vi.waitFor(() => expect(showMessageBox).toHaveBeenCalledOnce())

        expect(BrowserWindow.windows).toHaveLength(0)
        app.emit('window-all-closed')
        expect(app.quit).not.toHaveBeenCalled()
        expect(harness.dispose).toHaveBeenCalledOnce()
        expect(harness.beginLocalWorkerShutdown).toHaveBeenCalledBefore(
          harness.stopOwnedLocalWorker,
        )

        harness.answer(2)
        await app.waitForStartup()
        expect(app.exit).toHaveBeenCalledExactlyOnceWith(1)
      } finally {
        vi.unstubAllEnvs()
        vi.restoreAllMocks()
      }
    })
  })

  it('ignores second-instance while quitting', async () => {
    const { app, BrowserWindow } = await createLifecycleHarness()
    const window = BrowserWindow.windows[0]
    window.minimized = true
    app.emit('before-quit')

    app.emit('second-instance')

    expect(window.restore).not.toHaveBeenCalled()
  })

  it.each(['flush', 'renderer teardown'] as const)(
    'retains activation during %s until native close, creating one replacement',
    async phase => {
      const { app, BrowserWindow, flush, finishFlush } = await createLifecycleHarness()
      const closing = BrowserWindow.windows[0]
      closing.close()
      expect(flush).toHaveBeenCalledTimes(1)
      if (phase === 'renderer teardown') {
        const tornDown = new Promise<void>(resolve =>
          closing.webContents.once('destroyed', resolve),
        )
        finishFlush()
        await tornDown
      }
      app.emit('activate')
      app.emit('activate')
      expect(BrowserWindow.windows).toEqual([closing])
      if (phase === 'flush') {
        const tornDown = new Promise<void>(resolve =>
          closing.webContents.once('destroyed', resolve),
        )
        finishFlush()
        await tornDown
      }
      expect(BrowserWindow.windows).toEqual([closing])
      closing.finishClose()
      expect(BrowserWindow.windows).toHaveLength(1)
      expect(BrowserWindow.windows[0]).not.toBe(closing)
      app.emit('activate')
      expect(BrowserWindow.windows).toHaveLength(1)
      // Consuming the request must not reopen a later ordinary close.
      BrowserWindow.windows[0].finishClose()
      expect(BrowserWindow.windows).toHaveLength(0)
    },
  )

  it('does not turn activation of an existing window into a later reopen', async () => {
    const { app, BrowserWindow } = await createLifecycleHarness()
    const window = BrowserWindow.windows[0]
    // Visibility and focus are not evidence that a window is closing.
    app.emit('activate')
    expect(BrowserWindow.windows).toEqual([window])
    window.finishClose()
    expect(BrowserWindow.windows).toHaveLength(0)
    app.emit('activate')
    expect(BrowserWindow.windows).toHaveLength(1)
  })

  it('discards pending activation when quitting starts', async () => {
    const { app, BrowserWindow, finishFlush } = await createLifecycleHarness()
    const closing = BrowserWindow.windows[0]
    closing.close()
    app.emit('activate')
    app.emit('before-quit')
    const tornDown = new Promise<void>(resolve => closing.webContents.once('destroyed', resolve))
    finishFlush()
    await tornDown
    closing.finishClose()
    app.emit('activate')
    expect(BrowserWindow.windows).toHaveLength(0)
  })
})
