import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import { createTestUserDataDir, invokeHandledIpc, removeTestUserDataDirs } from './ipcTestUtils'

// #427: with a Worker, the Worker owns the approved-roots file. Main's persistence write goes to
// the Worker's sync handler, which approves in its own store; Main must not approve a second time.

const disposableModule = (exportName: string) => () => ({
  [exportName]: () => ({ dispose: vi.fn() }),
})

function mockDisposableModules(): void {
  vi.doMock(
    '../../../src/contexts/agent/presentation/main-ipc/register',
    disposableModule('registerAgentIpcHandlers'),
  )
  vi.doMock(
    '../../../src/contexts/terminal/presentation/main-ipc/register',
    disposableModule('registerPtyIpcHandlers'),
  )
  vi.doMock(
    '../../../src/contexts/update/presentation/main-ipc/register',
    disposableModule('registerAppUpdateIpcHandlers'),
  )
  vi.doMock(
    '../../../src/contexts/releaseNotes/presentation/main-ipc/register',
    disposableModule('registerReleaseNotesIpcHandlers'),
  )
  vi.doMock(
    '../../../src/contexts/filesystem/presentation/main-ipc/register',
    disposableModule('registerFilesystemIpcHandlers'),
  )
  vi.doMock(
    '../../../src/contexts/worktree/presentation/main-ipc/register',
    disposableModule('registerWorktreeIpcHandlers'),
  )
  vi.doMock(
    '../../../src/contexts/integration/presentation/main-ipc/register',
    disposableModule('registerIntegrationIpcHandlers'),
  )
  vi.doMock(
    '../../../src/contexts/workspace/presentation/main-ipc/register',
    disposableModule('registerWorkspaceIpcHandlers'),
  )
  vi.doMock(
    '../../../src/contexts/system/presentation/main-ipc/register',
    disposableModule('registerSystemIpcHandlers'),
  )
  vi.doMock(
    '../../../src/contexts/clipboard/presentation/main-ipc/register',
    disposableModule('registerClipboardIpcHandlers'),
  )
  vi.doMock(
    '../../../src/contexts/issueReport/presentation/main-ipc/register',
    disposableModule('registerIssueReportIpcHandlers'),
  )
  vi.doMock(
    '../../../src/app/main/ipc/registerWindowChromeIpcHandlers',
    disposableModule('registerWindowChromeIpcHandlers'),
  )
  vi.doMock(
    '../../../src/app/main/ipc/registerWindowMetricsIpcHandlers',
    disposableModule('registerWindowMetricsIpcHandlers'),
  )
  vi.doMock(
    '../../../src/app/main/ipc/registerDiagnosticsIpcHandlers',
    disposableModule('registerDiagnosticsIpcHandlers'),
  )
  vi.doMock(
    '../../../src/app/main/ipc/registerLocalWorkerIpcHandlers',
    disposableModule('registerLocalWorkerIpcHandlers'),
  )
  vi.doMock(
    '../../../src/app/main/ipc/registerWorkerClientIpcHandlers',
    disposableModule('registerWorkerClientIpcHandlers'),
  )
  vi.doMock(
    '../../../src/app/main/ipc/registerCliIpcHandlers',
    disposableModule('registerCliIpcHandlers'),
  )
  vi.doMock(
    '../../../src/app/main/ipc/registerControlSurfaceIpcHandlers',
    disposableModule('registerControlSurfaceIpcHandlers'),
  )
  vi.doMock(
    '../../../src/app/main/ipc/registerWebsiteWindowIpcHandlers',
    disposableModule('registerWebsiteWindowIpcHandlers'),
  )
}

describe('registerIpcHandlers with a Worker (#427)', () => {
  afterEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    removeTestUserDataDirs()
  })

  it('forwards the raw state write to the Worker and never approves in Main', async () => {
    vi.resetModules()
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const ipcMain = {
      handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      }),
      removeHandler: vi.fn(),
    }
    const approvedWorkspaces = {
      registerRoot: vi.fn(async () => undefined),
      registerRoots: vi.fn(async () => undefined),
      isPathApproved: vi.fn(async () => true),
    }
    const invokeControlSurface = vi.fn(async (_endpoint: unknown, request: { id: string }) => ({
      result: { ok: true, value: { ok: true, level: 'full', bytes: 1 } },
      request,
    }))

    const userDataDir = createTestUserDataDir()
    vi.doMock('electron', () => ({
      app: { getPath: vi.fn(() => userDataDir) },
      ipcMain,
      clipboard: { readText: vi.fn(() => ''), writeText: vi.fn() },
      dialog: { showOpenDialog: vi.fn() },
    }))
    mockDisposableModules()
    vi.doMock('../../../src/contexts/terminal/presentation/main-ipc/runtime', () => ({
      createPtyRuntime: () => ({}),
    }))
    vi.doMock('../../../src/contexts/update/infrastructure/main/AppUpdateService', () => ({
      createAppUpdateService: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/contexts/releaseNotes/infrastructure/main/ReleaseNotesService', () => ({
      createReleaseNotesService: () => ({ getCurrent: vi.fn(async () => ({ items: [] })) }),
    }))
    vi.doMock('../../../src/app/main/controlSurface/remote/remotePtyRuntime', () => ({
      createRemotePtyRuntime: () => ({}),
    }))
    vi.doMock('../../../src/app/main/controlSurface/remote/workerSyncBridge', () => ({
      registerWorkerSyncBridge: () => ({ dispose: vi.fn() }),
    }))
    vi.doMock('../../../src/app/main/controlSurface/remote/controlSurfaceHttpClient', async () => ({
      ...(await vi.importActual<object>(
        '../../../src/app/main/controlSurface/remote/controlSurfaceHttpClient',
      )),
      invokeControlSurface,
    }))

    const { registerIpcHandlers } = await import('../../../src/app/main/ipc/registerIpcHandlers')
    const disposable = registerIpcHandlers({
      approvedWorkspaces: approvedWorkspaces as never,
      workerEndpoint: { hostname: '127.0.0.1', port: 1, token: 't' } as never,
    })

    const raw = JSON.stringify({
      formatVersion: 1,
      activeWorkspaceId: 'w',
      workspaces: [{ id: 'w', name: 'W', path: '/tmp/new-root', nodes: [], spaces: [] }],
    })
    const result = await invokeHandledIpc<{ ok: boolean }>(
      handlers.get(IPC_CHANNELS.persistenceWriteWorkspaceStateRaw),
      null,
      { raw },
    )

    expect(result.ok).toBe(true)
    const writes = invokeControlSurface.mock.calls.filter(
      ([, request]) => request.id === 'sync.writeWorkspaceStateRaw',
    )
    expect(writes).toHaveLength(1)
    // Neither Main's store nor a Worker approval request is touched by the write.
    expect(approvedWorkspaces.registerRoot).not.toHaveBeenCalled()
    expect(approvedWorkspaces.registerRoots).not.toHaveBeenCalled()
    expect(invokeControlSurface.mock.calls.map(([, request]) => request.id)).not.toContain(
      'workspace.approveRoot',
    )

    disposable.dispose()
  })
})
