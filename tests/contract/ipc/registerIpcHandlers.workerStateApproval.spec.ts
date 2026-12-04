import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import { createTestUserDataDir, invokeHandledIpc, removeTestUserDataDirs } from './ipcTestUtils'

// #427: with a Worker, the Worker owns the approved-roots file. Main's persistence write goes to
// the Worker's sync handler, which approves in its own store; Main must not approve a second time.

const ROOT = '/src/'
const DISPOSABLE_MODULES: Array<[string, string]> = [
  ['contexts/agent/presentation/main-ipc/register', 'registerAgentIpcHandlers'],
  ['contexts/terminal/presentation/main-ipc/register', 'registerPtyIpcHandlers'],
  ['contexts/task/presentation/main-ipc/register', 'registerTaskIpcHandlers'],
  ['contexts/update/presentation/main-ipc/register', 'registerAppUpdateIpcHandlers'],
  ['contexts/releaseNotes/presentation/main-ipc/register', 'registerReleaseNotesIpcHandlers'],
  ['contexts/filesystem/presentation/main-ipc/register', 'registerFilesystemIpcHandlers'],
  ['contexts/worktree/presentation/main-ipc/register', 'registerWorktreeIpcHandlers'],
  ['contexts/integration/presentation/main-ipc/register', 'registerIntegrationIpcHandlers'],
  ['contexts/workspace/presentation/main-ipc/register', 'registerWorkspaceIpcHandlers'],
  ['contexts/system/presentation/main-ipc/register', 'registerSystemIpcHandlers'],
  ['contexts/clipboard/presentation/main-ipc/register', 'registerClipboardIpcHandlers'],
  ['contexts/issueReport/presentation/main-ipc/register', 'registerIssueReportIpcHandlers'],
  ['app/main/ipc/registerWindowChromeIpcHandlers', 'registerWindowChromeIpcHandlers'],
  ['app/main/ipc/registerWindowMetricsIpcHandlers', 'registerWindowMetricsIpcHandlers'],
  ['app/main/ipc/registerDiagnosticsIpcHandlers', 'registerDiagnosticsIpcHandlers'],
  ['app/main/ipc/registerLocalWorkerIpcHandlers', 'registerLocalWorkerIpcHandlers'],
  ['app/main/ipc/registerWorkerClientIpcHandlers', 'registerWorkerClientIpcHandlers'],
  ['app/main/ipc/registerCliIpcHandlers', 'registerCliIpcHandlers'],
  ['app/main/ipc/registerControlSurfaceIpcHandlers', 'registerControlSurfaceIpcHandlers'],
  ['app/main/ipc/registerWebsiteWindowIpcHandlers', 'registerWebsiteWindowIpcHandlers'],
]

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
    for (const [path, exportName] of DISPOSABLE_MODULES) {
      vi.doMock(`../../..${ROOT}${path}`, () => ({
        [exportName]: () => ({ dispose: vi.fn() }),
      }))
    }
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
