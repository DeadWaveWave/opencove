import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppQuitPersistenceFlush } from '@app/renderer/shell/hooks/useAppQuitPersistenceFlush'
import { useAppStore } from '@app/renderer/shell/store/useAppStore'
import { CANVAS_PENDING_WRITES_FLUSH_EVENT } from '@contexts/workspace/presentation/renderer/utils/persistence/pendingWritesFlushEvent'
const mocks = vi.hoisted(() => ({ drain: vi.fn() }))
vi.mock(
  '@contexts/workspace/presentation/renderer/utils/persistence/drain',
  async importOriginal => ({
    ...(await importOriginal<
      typeof import('@contexts/workspace/presentation/renderer/utils/persistence/drain')
    >()),
    drainPersistedStateAtQuit: mocks.drain,
  }),
)
const originalApi = window.opencoveApi
const originalState = useAppStore.getState()
afterEach(() => {
  useAppStore.setState(originalState, true)
  Object.defineProperty(window, 'opencoveApi', { configurable: true, value: originalApi })
})
it('reports a quit drain failure before completing the flush callback', async () => {
  let flush!: () => Promise<void>
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: {
      lifecycle: {
        onRequestPersistFlush: (listener: typeof flush) => {
          flush = listener
          return () => {}
        },
      },
      persistence: {
        writeAppState: vi.fn(async () => ({
          ok: true,
          level: 'full',
          bytes: 0,
          revision: 1,
          corrected: false,
        })),
      },
    },
  })
  mocks.drain.mockResolvedValue(false)
  const hook = renderHook(() => useAppQuitPersistenceFlush({ enabled: true }))
  try {
    await act(async () => {
      await expect(flush()).rejects.toThrow()
    })
    expect(useAppStore.getState().persistNotice).toMatchObject({ tone: 'error', kind: 'write' })
  } finally {
    hook.unmount()
  }
})

// The viewport's commit point answers the pending-writes event by writing the store (S8, #647).
// The quit flush must dispatch it before it captures the state it persists.
it('dispatches the pending-writes event before it captures the state to persist', async () => {
  let flush!: () => Promise<void>
  const writeAppState = vi.fn(async () => ({
    ok: true,
    level: 'full',
    bytes: 0,
    revision: 1,
    corrected: false,
  }))
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: {
      lifecycle: {
        onRequestPersistFlush: (listener: typeof flush) => {
          flush = listener
          return () => {}
        },
      },
      persistence: { writeAppState },
    },
  })
  mocks.drain.mockResolvedValue(true)
  useAppStore.setState({ workspaces: [], activeWorkspaceId: null })
  const listener = (): void => {
    useAppStore.getState().setAgentSettings(settings => ({ ...settings, uiTheme: 'light' }))
  }
  window.addEventListener(CANVAS_PENDING_WRITES_FLUSH_EVENT, listener)
  const hook = renderHook(() => useAppQuitPersistenceFlush({ enabled: true }))
  try {
    await act(async () => {
      await flush()
    })
    const captured = mocks.drain.mock.calls.at(-1)?.[0] as {
      state: { settings: { uiTheme: string } }
    }
    expect(captured.state.settings.uiTheme).toBe('light')
  } finally {
    window.removeEventListener(CANVAS_PENDING_WRITES_FLUSH_EVENT, listener)
    hook.unmount()
  }
})
