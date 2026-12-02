import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import { invokeHandledIpc } from './ipcTestUtils'

type Listener = (...args: unknown[]) => void

type NativeOutcome = 'show' | 'failed' | 'silent'

function createElectronHarness({
  focused,
  native = 'show',
}: {
  focused: boolean
  /** What the OS does after `show()`: report it, fail with an error string, or say nothing. */
  native?: NativeOutcome
}) {
  const logError = vi.fn()
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const created: FakeNotification[] = []
  const appWindow = {
    isDestroyed: () => false,
    isFocused: vi.fn(() => focused),
    isMinimized: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    webContents: { isDestroyed: () => false, send: vi.fn() },
  }

  class FakeNotification {
    static isSupported = vi.fn(() => true)
    readonly listeners = new Map<string, Set<Listener>>()
    readonly show = vi.fn(() => {
      if (native === 'show') {
        queueMicrotask(() => this.emit('show'))
      } else if (native === 'failed') {
        queueMicrotask(() => this.emit('failed', {}, 'Notifications are not allowed'))
      }
    })
    readonly close = vi.fn()
    removeAllListeners(event: string) {
      this.listeners.delete(event)
      return this
    }
    constructor(readonly options: Record<string, unknown>) {
      created.push(this)
    }
    once(event: string, listener: Listener) {
      const wrapped: Listener = (...args) => {
        this.removeListener(event, wrapped)
        listener(...args)
      }
      ;(wrapped as unknown as { original: Listener }).original = listener
      this.on(event, wrapped)
      return this
    }
    on(event: string, listener: Listener) {
      const set = this.listeners.get(event) ?? new Set()
      set.add(listener)
      this.listeners.set(event, set)
      return this
    }
    removeListener(event: string, listener: Listener) {
      const set = this.listeners.get(event)
      for (const candidate of [...(set ?? [])]) {
        if (
          candidate === listener ||
          (candidate as unknown as { original?: Listener }).original === listener
        ) {
          set?.delete(candidate)
        }
      }
      return this
    }
    listenerCount(event: string) {
      return this.listeners.get(event)?.size ?? 0
    }
    emit(event: string, ...args: unknown[]) {
      for (const listener of [...(this.listeners.get(event) ?? [])]) {
        listener(...args)
      }
    }
    click() {
      this.emit('click')
    }
  }

  vi.doMock('node:child_process', () => ({ execFile: vi.fn(), default: { execFile: vi.fn() } }))
  vi.doMock('electron', () => ({
    BrowserWindow: { getAllWindows: vi.fn(() => [appWindow]) },
    dialog: { showSaveDialog: vi.fn() },
    Notification: FakeNotification,
    ipcMain: {
      handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      }),
      removeHandler: vi.fn(),
    },
  }))

  const show = async (payload: Record<string, unknown>) => {
    const { registerSystemIpcHandlers } =
      await import('../../../src/contexts/system/presentation/main-ipc/register')
    if (!handlers.has(IPC_CHANNELS.systemShowNotification)) {
      registerSystemIpcHandlers({ reportNotificationFailure: logError })
    }
    return await invokeHandledIpc(handlers.get(IPC_CHANNELS.systemShowNotification), null, payload)
  }

  return { appWindow, created, show, logError }
}

afterEach(() => {
  vi.resetModules()
  vi.restoreAllMocks()
  globalThis.__opencoveSystemNotificationTestState = undefined
})

describe('system notifications', () => {
  it('are dropped while an OpenCove window is in the foreground', async () => {
    const { created, show } = createElectronHarness({ focused: true })
    await expect(show({ id: 'n1', title: 'Codex', silent: true })).resolves.toEqual({
      shown: false,
    })
    expect(created).toHaveLength(0)
  })

  it('show silently in the background, and a click focuses the app and names the notification', async () => {
    const { appWindow, created, show } = createElectronHarness({ focused: false })
    await expect(
      show({ id: 'n1', title: 'Codex', body: 'Standby', silent: true }),
    ).resolves.toEqual({ shown: true })
    expect(created[0]?.options).toEqual({ title: 'Codex', body: 'Standby', silent: true })
    expect(created[0]?.show).toHaveBeenCalledOnce()

    created[0]?.click()
    expect(appWindow.focus).toHaveBeenCalledOnce()
    expect(appWindow.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.systemNotificationActivated,
      { id: 'n1' },
    )
  })

  it('close the notification a coalesced one replaces', async () => {
    const { created, show } = createElectronHarness({ focused: false })
    await show({ id: 'n1', title: 'Codex' })
    await show({ id: 'n2', title: '2 Agents need you', replacesId: 'n1' })
    expect(created[0]?.close).toHaveBeenCalledOnce()
    expect(created[1]?.close).not.toHaveBeenCalled()
  })

  it('are recorded, not shown, under the E2E harness, which can pretend focus and click', async () => {
    const { appWindow, created, show } = createElectronHarness({ focused: false })
    const { installSystemNotificationTestHarness } =
      await import('../../../src/contexts/system/presentation/main-ipc/systemNotifications')
    installSystemNotificationTestHarness()
    const harness = globalThis.__opencoveSystemNotificationTestState!

    harness.foreground = true
    await expect(show({ id: 'n1', title: 'Codex' })).resolves.toEqual({ shown: false })
    harness.foreground = null
    await expect(show({ id: 'n2', title: 'Codex', silent: true })).resolves.toEqual({
      shown: true,
    })

    expect(created).toHaveLength(0)
    expect(harness.shown).toEqual([
      { id: 'n2', title: 'Codex', body: null, silent: true, replacesId: null },
    ])
    expect(harness.click('n2')).toBe(true)
    expect(appWindow.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.systemNotificationActivated,
      { id: 'n2' },
    )
  })

  describe('when the operating system cannot show them', () => {
    it('report shown for a notification the OS shows, and leave only the click listener', async () => {
      const { created, show } = createElectronHarness({ focused: false })
      await expect(show({ id: 'n1', title: 'Codex' })).resolves.toEqual({ shown: true })
      expect(created[0]?.listenerCount('show')).toBe(0)
      expect(created[0]?.listenerCount('failed')).toBe(0)
      expect(created[0]?.listenerCount('click')).toBe(1)
    })

    it('report shown false on a failed event, drop the retained notification and the listeners', async () => {
      const { created, show } = createElectronHarness({ focused: false, native: 'failed' })
      await expect(show({ id: 'n1', title: 'Codex' })).resolves.toEqual({
        shown: false,
        failed: true,
      })
      expect(created[0]?.listenerCount('show')).toBe(0)
      expect(created[0]?.listenerCount('failed')).toBe(0)
      expect(created[0]?.listenerCount('click')).toBe(0)
      // The retained map no longer holds n1: replacing it closes nothing.
      await show({ id: 'n2', title: 'Codex', replacesId: 'n1' })
      expect(created[0]?.close).not.toHaveBeenCalled()
    })

    it('log the failure once per app run, with the error string', async () => {
      const { logError, show } = createElectronHarness({ focused: false, native: 'failed' })
      await show({ id: 'n1', title: 'Codex' })
      await show({ id: 'n2', title: 'Codex' })
      expect(logError).toHaveBeenCalledOnce()
      expect(logError).toHaveBeenCalledWith('Notifications are not allowed')
    })

    it.each(['show', 'failed'] as const)(
      'clears the cap timer once the OS has said %s',
      async native => {
        vi.useFakeTimers()
        try {
          const { show } = createElectronHarness({ focused: false, native })
          const result = show({ id: 'n1', title: 'Codex' })
          await vi.advanceTimersByTimeAsync(0)
          await result
          expect(vi.getTimerCount()).toBe(0)
        } finally {
          vi.useRealTimers()
        }
      },
    )

    it('keep today’s answer when neither event arrives within the cap, and clean up', async () => {
      vi.useFakeTimers()
      try {
        const { created, show, logError } = createElectronHarness({
          focused: false,
          native: 'silent',
        })
        const result = show({ id: 'n1', title: 'Codex' })
        await vi.waitFor(() => expect(created).toHaveLength(1))
        await vi.advanceTimersByTimeAsync(1_000)
        await expect(result).resolves.toEqual({ shown: true })
        expect(created[0]?.listenerCount('show')).toBe(0)
        expect(created[0]?.listenerCount('failed')).toBe(0)
        expect(logError).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
