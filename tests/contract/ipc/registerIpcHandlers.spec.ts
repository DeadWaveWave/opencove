import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PersistWriteResult } from '../../../src/shared/contracts/dto'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import { createTestUserDataDir, invokeHandledIpc, removeTestUserDataDirs } from './ipcTestUtils'

async function waitForMockCalls(
  mockFn: { mock: { calls: unknown[] } },
  expectedCalls: number,
  remainingChecks = 50,
): Promise<void> {
  if (mockFn.mock.calls.length >= expectedCalls) {
    return
  }

  if (remainingChecks <= 0) {
    throw new Error(
      `Timed out waiting for ${expectedCalls} calls (got ${mockFn.mock.calls.length}).`,
    )
  }

  await Promise.resolve()
  await waitForMockCalls(mockFn, expectedCalls, remainingChecks - 1)
}

function createIpcHarness() {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const ipcMain = {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler)
    }),
    removeHandler: vi.fn((channel: string) => {
      handlers.delete(channel)
    }),
  }

  return { handlers, ipcMain }
}

function createPersistenceStoreStub() {
  const writeResult: PersistWriteResult = { ok: true, level: 'full', bytes: 0 }

  return {
    readWorkspaceStateRaw: vi.fn(async () => null),
    writeWorkspaceStateRaw: vi.fn(async (_raw: string) => writeResult),
    readAppState: vi.fn(async () => null),
    readAppStateRevision: vi.fn(async () => 0),
    writeAppState: vi.fn(async (_state: unknown) => writeResult),
    readNodeScrollback: vi.fn(async (_nodeId: string) => null),
    writeNodeScrollback: vi.fn(async (_nodeId: string, _scrollback: string | null) => writeResult),
    consumeRecovery: vi.fn(() => null),
    dispose: vi.fn(),
  }
}

describe('registerIpcHandlers', () => {
  afterEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    removeTestUserDataDirs()
  })

  // Scoped mocks require a cold import of the Main composition inside this test.
  // Its module transformation can exceed the default 5 s on Windows; the retry
  // assertions below do not rely on wall-clock timing.
  it('retries failed persistence initialization', { timeout: 15_000 }, async () => {
    const store = createPersistenceStoreStub()
    const agentTitleCacheStore = {
      read: vi.fn(),
      write: vi.fn(),
      pruneMissing: vi.fn(),
      dispose: vi.fn(),
    }
    const createPersistenceStore = vi
      .fn()
      .mockRejectedValueOnce(new Error('database locked'))
      .mockResolvedValueOnce(store)
    const createAgentSessionTitleCacheStore = vi.fn().mockResolvedValue(agentTitleCacheStore)
    const processEngine = { kind: 'injected-process-engine' }
    const createPtyRuntime = vi.fn(() => ({}))
    const createMainTerminalProcessEngine = vi.fn(() => processEngine)

    let getStore: (() => Promise<typeof store>) | null = null
    let getAgentTitleCacheStore: (() => Promise<typeof agentTitleCacheStore>) | null = null

    const ipcMain = {
      handle: vi.fn(),
      removeHandler: vi.fn(),
    }

    const clipboard = {
      readText: vi.fn(() => ''),
      writeText: vi.fn(),
    }

    const userDataDir = createTestUserDataDir()
    vi.doMock('electron', () => ({
      app: { getPath: vi.fn(() => userDataDir) },
      ipcMain,
      clipboard,
    }))
    vi.doMock('../../../src/contexts/agent/presentation/main-ipc/register', () => ({
      registerAgentIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/agent/infrastructure', () => ({
      createAgentMainIpcPorts: (options: {
        getAgentSessionTitleCacheStore: () => Promise<typeof agentTitleCacheStore>
      }) => {
        getAgentTitleCacheStore = options.getAgentSessionTitleCacheStore
        return {}
      },
      createAgentSessionObservation: () => ({}),
    }))
    vi.doMock('../../../src/contexts/agent/infrastructure/cli/AgentSessionTitleCacheStore', () => ({
      createAgentSessionTitleCacheStore,
    }))
    vi.doMock('../../../src/contexts/terminal/presentation/main-ipc/register', () => ({
      registerPtyIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/terminal/presentation/main-ipc/runtime', () => ({
      createPtyRuntime,
    }))
    vi.doMock('../../../src/app/main/terminal/mainTerminalProcessEngineFactory', () => ({
      createMainTerminalProcessEngine,
    }))
    vi.doMock('../../../src/contexts/task/presentation/main-ipc/register', () => ({
      registerTaskIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/workspace/presentation/main-ipc/register', () => ({
      registerWorkspaceIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/update/presentation/main-ipc/register', () => ({
      registerAppUpdateIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/update/infrastructure/main/AppUpdateService', () => ({
      createAppUpdateService: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/releaseNotes/presentation/main-ipc/register', () => ({
      registerReleaseNotesIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/releaseNotes/infrastructure/main/ReleaseNotesService', () => ({
      createReleaseNotesService: () => ({ getCurrent: vi.fn(async () => ({ items: [] })) }),
    }))
    vi.doMock('../../../src/contexts/worktree/presentation/main-ipc/register', () => ({
      registerWorktreeIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock(
      '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStore',
      () => ({
        createApprovedWorkspaceStore: () => ({ registerRoot: vi.fn(async () => undefined) }),
      }),
    )
    vi.doMock('../../../src/platform/persistence/sqlite/PersistenceStore', () => ({
      createPersistenceStore,
    }))
    vi.doMock('../../../src/platform/persistence/sqlite/ipc/register', () => ({
      registerPersistenceIpcHandlers: (nextGetStore: () => Promise<typeof store>) => {
        getStore = nextGetStore
        return { dispose: vi.fn() }
      },
    }))

    const { registerIpcHandlers } = await import('../../../src/app/main/ipc/registerIpcHandlers')
    const disposable = registerIpcHandlers()

    expect(createMainTerminalProcessEngine).toHaveBeenCalledTimes(1)
    expect(createPtyRuntime).toHaveBeenCalledWith(expect.objectContaining({ processEngine }))

    await expect(getStore?.()).rejects.toThrow('database locked')
    await expect(getStore?.()).resolves.toBe(store)
    await expect(getAgentTitleCacheStore?.()).resolves.toBe(agentTitleCacheStore)
    expect(createPersistenceStore).toHaveBeenCalledTimes(2)
    expect(createAgentSessionTitleCacheStore).toHaveBeenCalledTimes(1)

    disposable.dispose()
    await waitForMockCalls(store.dispose, 1)
    await waitForMockCalls(agentTitleCacheStore.dispose, 1)
    expect(store.dispose).toHaveBeenCalledTimes(1)
    expect(agentTitleCacheStore.dispose).toHaveBeenCalledTimes(1)
  })

  it('hydrates persisted workspace roots before local workspace guards run', async () => {
    vi.resetModules()

    const { handlers, ipcMain } = createIpcHarness()
    // Electron 44+: an asynchronous write that settles in a later macrotask.
    let written: string | null = null
    const clipboard = {
      readText: vi.fn(() => ''),
      writeText: vi.fn(async (text: string) => {
        await new Promise(resolve => setTimeout(resolve, 20))
        written = text
      }),
    }

    let releaseHydration: (() => void) | null = null
    const hydrationBarrier = new Promise<void>(resolve => {
      releaseHydration = resolve
    })

    const approvedRoots = new Set<string>()
    const approvedWorkspaces = {
      registerRoot: vi.fn(async (rootPath: string) => {
        if (rootPath === '/tmp/persisted-workspace') {
          await hydrationBarrier
        }

        approvedRoots.add(rootPath)
      }),
      isPathApproved: vi.fn(async (targetPath: string) => approvedRoots.has(targetPath)),
    }

    const persistenceStore = createPersistenceStoreStub()
    persistenceStore.readAppState = vi.fn(async () => ({
      activeWorkspaceId: 'workspace-1',
      workspaces: [
        {
          id: 'workspace-1',
          name: 'Persisted',
          path: '/tmp/persisted-workspace',
          nodes: [],
        },
      ],
    }))

    const createPersistenceStore = vi.fn().mockResolvedValue(persistenceStore)

    const userDataDir = createTestUserDataDir()
    vi.doMock('electron', () => ({
      app: { getPath: vi.fn(() => userDataDir) },
      ipcMain,
      clipboard,
      dialog: { showOpenDialog: vi.fn() },
    }))
    vi.doMock('../../../src/contexts/agent/presentation/main-ipc/register', () => ({
      registerAgentIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/terminal/presentation/main-ipc/register', () => ({
      registerPtyIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/terminal/presentation/main-ipc/runtime', () => ({
      createPtyRuntime: () => ({}),
    }))
    vi.doMock('../../../src/contexts/task/presentation/main-ipc/register', () => ({
      registerTaskIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/update/presentation/main-ipc/register', () => ({
      registerAppUpdateIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/update/infrastructure/main/AppUpdateService', () => ({
      createAppUpdateService: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/releaseNotes/presentation/main-ipc/register', () => ({
      registerReleaseNotesIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/releaseNotes/infrastructure/main/ReleaseNotesService', () => ({
      createReleaseNotesService: () => ({ getCurrent: vi.fn(async () => ({ items: [] })) }),
    }))
    vi.doMock('../../../src/contexts/filesystem/presentation/main-ipc/register', () => ({
      registerFilesystemIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/worktree/presentation/main-ipc/register', () => ({
      registerWorktreeIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/integration/presentation/main-ipc/register', () => ({
      registerIntegrationIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/platform/persistence/sqlite/PersistenceStore', () => ({
      createPersistenceStore,
    }))
    let persistenceOptions: { approveStateRoots?: (state: unknown) => Promise<void> } | null = null
    vi.doMock('../../../src/platform/persistence/sqlite/ipc/register', () => ({
      registerPersistenceIpcHandlers: (_getStore: unknown, options: typeof persistenceOptions) => {
        persistenceOptions = options
        return { dispose: vi.fn() }
      },
    }))
    vi.doMock('../../../src/app/main/ipc/registerWindowChromeIpcHandlers', () => ({
      registerWindowChromeIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/app/main/ipc/registerWindowMetricsIpcHandlers', () => ({
      registerWindowMetricsIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/app/main/ipc/registerDiagnosticsIpcHandlers', () => ({
      registerDiagnosticsIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/system/presentation/main-ipc/register', () => ({
      registerSystemIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/app/main/ipc/registerLocalWorkerIpcHandlers', () => ({
      registerLocalWorkerIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/app/main/ipc/registerWorkerClientIpcHandlers', () => ({
      registerWorkerClientIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/app/main/ipc/registerCliIpcHandlers', () => ({
      registerCliIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/app/main/ipc/registerControlSurfaceIpcHandlers', () => ({
      registerControlSurfaceIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/app/main/ipc/registerWebsiteWindowIpcHandlers', () => ({
      registerWebsiteWindowIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/clipboard/presentation/main-ipc/register', () => ({
      registerClipboardIpcHandlers: () => ({ dispose: vi.fn() }),
    }))
    vi.doUnmock('../../../src/contexts/workspace/presentation/main-ipc/register')

    const { registerIpcHandlers } = await import('../../../src/app/main/ipc/registerIpcHandlers')
    const disposable = registerIpcHandlers({
      approvedWorkspaces,
    })

    const copyHandler = handlers.get(IPC_CHANNELS.workspaceCopyPath)
    expect(copyHandler).toBeTypeOf('function')

    const copyPromise = invokeHandledIpc(copyHandler, null, { path: '/tmp/persisted-workspace' })

    await Promise.resolve()
    expect(clipboard.writeText).not.toHaveBeenCalled()
    expect(approvedWorkspaces.isPathApproved).not.toHaveBeenCalled()

    releaseHydration?.()

    await expect(copyPromise).resolves.toBeUndefined()
    expect(approvedWorkspaces.registerRoot).toHaveBeenCalledWith('/tmp/persisted-workspace')
    expect(approvedWorkspaces.isPathApproved).toHaveBeenCalledWith('/tmp/persisted-workspace')
    expect(clipboard.writeText).toHaveBeenCalledWith('/tmp/persisted-workspace')
    // The handler resolved only after the write settled.
    expect(written).toBe('/tmp/persisted-workspace')

    // A rejected write reaches the caller as an error, not as a success.
    clipboard.writeText.mockRejectedValueOnce(new Error('clipboard denied'))
    await expect(
      invokeHandledIpc(copyHandler, null, { path: '/tmp/persisted-workspace' }),
    ).rejects.toBeDefined()

    // #427: Main's persistence write boundary is built with the port that approves the roots of
    // a written state, on the same guarded store the path checks use.
    await persistenceOptions?.approveStateRoots?.({
      formatVersion: 1,
      activeWorkspaceId: 'workspace-2',
      workspaces: [
        { id: 'workspace-2', name: 'Written', path: '/tmp/written-workspace', nodes: [] },
      ],
    })
    expect(approvedWorkspaces.registerRoot).toHaveBeenCalledWith('/tmp/written-workspace')
    expect(approvedRoots.has('/tmp/written-workspace')).toBe(true)

    disposable.dispose()
  })
})
