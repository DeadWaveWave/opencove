import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFile } from 'node:fs/promises'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import type { ApprovedWorkspaceStore } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStore'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import type { PtyRuntime } from '../../../src/contexts/terminal/presentation/main-ipc/runtime'
import { invokeHandledIpc } from './ipcTestUtils'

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

function createApprovedWorkspaceStoreMock({
  isPathApproved = true,
}: {
  isPathApproved?: boolean
} = {}): ApprovedWorkspaceStore {
  return {
    registerRoot: vi.fn(async () => undefined),
    isPathApproved: vi.fn(async () => isPathApproved),
  }
}

function createPtyRuntimeMock(): PtyRuntime {
  return {
    spawnSession: vi.fn(async () => ({ sessionId: 'session-1' })),
    write: vi.fn(async () => undefined),
    resize: vi.fn(async () => undefined),
    kill: vi.fn(async () => undefined),
    attach: vi.fn(async () => undefined),
    detach: vi.fn(async () => undefined),
    snapshot: vi.fn(async () => ''),
    presentationSnapshot: vi.fn(async () => ({
      sessionId: 'session-1',
      epoch: 1,
      appliedSeq: 0,
      presentationRevision: 0,
      cols: 80,
      rows: 24,
      bufferKind: 'normal',
      cursor: { x: 0, y: 0 },
      title: null,
      serializedScreen: '',
    })),
    startSessionStateWatcher: vi.fn(),
    dispose: vi.fn(),
  }
}

function createPersistenceStoreMock(appState: unknown = null): PersistenceStore {
  return {
    readAppState: vi.fn(async () => appState),
  } as unknown as PersistenceStore
}

const originalPlatform = process.platform

afterEach(() => {
  Object.defineProperty(process, 'platform', {
    value: originalPlatform,
    configurable: true,
  })
  delete process.env.OPENCODE_TUI_CONFIG
  vi.doUnmock('node:child_process')
})

describe('IPC approved workspace guards', () => {
  it('blocks pty:spawn outside approved roots', async () => {
    vi.resetModules()

    const { handlers, ipcMain } = createIpcHarness()
    vi.doMock('electron', () => ({ app: { getPath: () => process.cwd() }, ipcMain }))

    const runtime = createPtyRuntimeMock()
    const store = createApprovedWorkspaceStoreMock({ isPathApproved: false })

    const { registerPtyIpcHandlers } =
      await import('../../../src/contexts/terminal/presentation/main-ipc/register')
    const disposable = registerPtyIpcHandlers(runtime, store)

    const spawnHandler = handlers.get(IPC_CHANNELS.ptySpawn)
    expect(spawnHandler).toBeTypeOf('function')

    await expect(
      invokeHandledIpc(spawnHandler, null, { cwd: 'relative/path', cols: 80, rows: 24 }),
    ).rejects.toMatchObject({ code: 'common.invalid_input' })

    await expect(
      invokeHandledIpc(spawnHandler, null, { cwd: '/tmp/outside-approved', cols: 80, rows: 24 }),
    ).rejects.toThrow(/outside approved workspaces/)
    expect(store.isPathApproved).toHaveBeenCalledWith('/tmp/outside-approved')

    disposable.dispose()
    expect(ipcMain.removeHandler).toHaveBeenCalledWith(IPC_CHANNELS.ptySpawn)
  })

  it('allows pty:spawn within approved roots', async () => {
    vi.resetModules()

    const { handlers, ipcMain } = createIpcHarness()
    vi.doMock('electron', () => ({ app: { getPath: () => process.cwd() }, ipcMain }))

    const runtime = createPtyRuntimeMock()
    const store = createApprovedWorkspaceStoreMock({ isPathApproved: true })

    const { registerPtyIpcHandlers } =
      await import('../../../src/contexts/terminal/presentation/main-ipc/register')
    registerPtyIpcHandlers(runtime, store)

    const spawnHandler = handlers.get(IPC_CHANNELS.ptySpawn)
    expect(spawnHandler).toBeTypeOf('function')

    await expect(
      invokeHandledIpc(spawnHandler, null, { cwd: '/tmp/approved', cols: 80, rows: 24 }),
    ).resolves.toEqual({ sessionId: 'session-1' })

    expect(store.isPathApproved).toHaveBeenCalledWith('/tmp/approved')
    expect(runtime.spawnSession).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/tmp/approved',
        cols: 80,
        rows: 24,
      }),
    )
  })

  it('blocks agent:launch outside approved roots', async () => {
    vi.resetModules()

    const previousNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'test'

    try {
      const { handlers, ipcMain } = createIpcHarness()
      vi.doMock('electron', () => ({ app: { getPath: () => process.cwd() }, ipcMain }))

      const runtime = createPtyRuntimeMock()
      const store = createApprovedWorkspaceStoreMock({ isPathApproved: false })
      const persistenceStore = createPersistenceStoreMock()

      const { registerAgentIpcHandlers } =
        await import('../../../src/contexts/agent/presentation/main-ipc/register')
      const { createAgentMainIpcPorts } =
        await import('../../../src/contexts/agent/infrastructure/mainIpc/createAgentMainIpcPorts')
      registerAgentIpcHandlers(
        runtime,
        store,
        createAgentMainIpcPorts({
          getUserDataPath: () => process.cwd(),
          getPersistenceStore: async () => persistenceStore,
        }),
      )

      const launchHandler = handlers.get(IPC_CHANNELS.agentLaunch)
      expect(launchHandler).toBeTypeOf('function')

      await expect(
        invokeHandledIpc(launchHandler, null, {
          provider: 'codex',
          cwd: 'relative/path',
          prompt: 'hello',
          cols: 80,
          rows: 24,
        }),
      ).rejects.toMatchObject({ code: 'common.invalid_input' })

      await expect(
        invokeHandledIpc(launchHandler, null, {
          provider: 'codex',
          cwd: '/tmp/outside-approved',
          prompt: 'hello',
          cols: 80,
          rows: 24,
        }),
      ).rejects.toThrow(/outside approved workspaces/)
      expect(store.isPathApproved).toHaveBeenCalledWith('/tmp/outside-approved')
    } finally {
      if (typeof previousNodeEnv === 'string') {
        process.env.NODE_ENV = previousNodeEnv
      } else {
        delete process.env.NODE_ENV
      }
    }
  })

  it('allows agent:launch within approved roots', async () => {
    vi.resetModules()

    const previousNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'test'

    try {
      const { handlers, ipcMain } = createIpcHarness()
      vi.doMock('electron', () => ({ app: { getPath: () => process.cwd() }, ipcMain }))

      const runtime = createPtyRuntimeMock()
      const store = createApprovedWorkspaceStoreMock({ isPathApproved: true })
      const persistenceStore = createPersistenceStoreMock()

      const { registerAgentIpcHandlers } =
        await import('../../../src/contexts/agent/presentation/main-ipc/register')
      const { createAgentMainIpcPorts } =
        await import('../../../src/contexts/agent/infrastructure/mainIpc/createAgentMainIpcPorts')
      registerAgentIpcHandlers(
        runtime,
        store,
        createAgentMainIpcPorts({
          getUserDataPath: () => process.cwd(),
          getPersistenceStore: async () => persistenceStore,
        }),
      )

      const launchHandler = handlers.get(IPC_CHANNELS.agentLaunch)
      expect(launchHandler).toBeTypeOf('function')

      const result = await invokeHandledIpc(launchHandler, null, {
        provider: 'codex',
        cwd: '/tmp/approved',
        prompt: 'hello',
        cols: 80,
        rows: 24,
      })

      expect(store.isPathApproved).toHaveBeenCalledWith('/tmp/approved')
      expect(runtime.spawnSession).toHaveBeenCalledTimes(1)
      expect(result).toEqual(expect.objectContaining({ sessionId: 'session-1', provider: 'codex' }))
    } finally {
      if (typeof previousNodeEnv === 'string') {
        process.env.NODE_ENV = previousNodeEnv
      } else {
        delete process.env.NODE_ENV
      }
    }
  })

  it('starts agent state watcher in the background without blocking launch', async () => {
    vi.resetModules()

    const previousNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'

    try {
      const { handlers, ipcMain } = createIpcHarness()
      vi.doMock('electron', () => ({ app: { getPath: () => process.cwd() }, ipcMain }))
      vi.doMock('../../../src/contexts/agent/infrastructure/cli/AgentLaunchSpawnResolver', () => ({
        resolveAgentLaunchSpawn: vi.fn(async ({ cwd, command, args, env }) => ({
          command,
          args,
          cwd,
          env: env ?? { PATH: '/shell/bin' },
          profileId: null,
          runtimeKind: 'posix',
        })),
      }))

      const runtime = createPtyRuntimeMock()
      const store = createApprovedWorkspaceStoreMock({ isPathApproved: true })
      const persistenceStore = createPersistenceStoreMock()

      const { registerAgentIpcHandlers } =
        await import('../../../src/contexts/agent/presentation/main-ipc/register')
      const { createAgentMainIpcPorts } =
        await import('../../../src/contexts/agent/infrastructure/mainIpc/createAgentMainIpcPorts')
      registerAgentIpcHandlers(
        runtime,
        store,
        createAgentMainIpcPorts({
          getUserDataPath: () => process.cwd(),
          getPersistenceStore: async () => persistenceStore,
        }),
      )

      const launchHandler = handlers.get(IPC_CHANNELS.agentLaunch)
      expect(launchHandler).toBeTypeOf('function')

      const result = await invokeHandledIpc(launchHandler, null, {
        provider: 'codex',
        cwd: '/tmp/approved',
        prompt: '',
        cols: 80,
        rows: 24,
      })

      expect(result).toEqual(
        expect.objectContaining({
          sessionId: 'session-1',
          provider: 'codex',
          resumeSessionId: null,
        }),
      )
      expect(runtime.startSessionStateWatcher).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: 'session-1',
          provider: 'codex',
          cwd: '/tmp/approved',
          resumeSessionId: null,
        }),
      )
    } finally {
      if (typeof previousNodeEnv === 'string') {
        process.env.NODE_ENV = previousNodeEnv
      } else {
        delete process.env.NODE_ENV
      }
    }
  })

  it('injects a system OpenCode TUI config for embedded launches', async () => {
    vi.resetModules()

    const previousNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'test'

    try {
      const { handlers, ipcMain } = createIpcHarness()
      vi.doMock('electron', () => ({ app: { getPath: () => process.cwd() }, ipcMain }))

      const runtime = createPtyRuntimeMock()
      const store = createApprovedWorkspaceStoreMock({ isPathApproved: true })
      const persistenceStore = createPersistenceStoreMock()

      const { registerAgentIpcHandlers } =
        await import('../../../src/contexts/agent/presentation/main-ipc/register')
      const { createAgentMainIpcPorts } =
        await import('../../../src/contexts/agent/infrastructure/mainIpc/createAgentMainIpcPorts')
      registerAgentIpcHandlers(
        runtime,
        store,
        createAgentMainIpcPorts({
          getUserDataPath: () => process.cwd(),
          getPersistenceStore: async () => persistenceStore,
        }),
      )

      const launchHandler = handlers.get(IPC_CHANNELS.agentLaunch)
      expect(launchHandler).toBeTypeOf('function')

      const result = await invokeHandledIpc(launchHandler, null, {
        provider: 'opencode',
        cwd: '/tmp/approved',
        prompt: 'Ship the fix',
        cols: 80,
        rows: 24,
      })

      expect(result).toEqual(
        expect.objectContaining({
          sessionId: 'session-1',
          provider: 'opencode',
        }),
      )

      const spawnCall = vi.mocked(runtime.spawnSession).mock.calls[0]?.[0]
      expect(spawnCall).toEqual(
        expect.objectContaining({
          cwd: '/tmp/approved',
          command: expect.any(String),
          args: expect.any(Array),
          env: expect.objectContaining({
            OPENCOVE_OPENCODE_SERVER_HOSTNAME: '127.0.0.1',
            OPENCOVE_OPENCODE_SERVER_PORT: expect.any(String),
            OPENCODE_TUI_CONFIG: expect.any(String),
          }),
        }),
      )

      const opencodeTuiConfigPath = spawnCall?.env?.OPENCODE_TUI_CONFIG
      expect(opencodeTuiConfigPath).toBeTypeOf('string')

      const parsedConfig = JSON.parse(await readFile(opencodeTuiConfigPath as string, 'utf8'))
      expect(parsedConfig).toEqual({
        $schema: 'https://opencode.ai/tui.json',
        theme: 'system',
      })
    } finally {
      if (typeof previousNodeEnv === 'string') {
        process.env.NODE_ENV = previousNodeEnv
      } else {
        delete process.env.NODE_ENV
      }
    }
  })

  it('blocks task:suggest-title outside approved roots', async () => {
    vi.resetModules()

    const previousNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'test'

    try {
      const { handlers, ipcMain } = createIpcHarness()
      vi.doMock('electron', () => ({ app: { getPath: () => process.cwd() }, ipcMain }))

      const store = createApprovedWorkspaceStoreMock({ isPathApproved: false })

      const { registerTaskIpcHandlers } =
        await import('../../../src/contexts/task/presentation/main-ipc/register')
      const { createTaskTitlePort } =
        await import('../../../src/contexts/task/infrastructure/cli/createTaskTitlePort')
      registerTaskIpcHandlers(store, createTaskTitlePort())

      const suggestHandler = handlers.get(IPC_CHANNELS.taskSuggestTitle)
      expect(suggestHandler).toBeTypeOf('function')

      await expect(
        invokeHandledIpc(suggestHandler, null, {
          provider: 'codex',
          cwd: 'relative/path',
          requirement: 'Add tests',
        }),
      ).rejects.toMatchObject({ code: 'common.invalid_input' })

      await expect(
        invokeHandledIpc(suggestHandler, null, {
          provider: 'codex',
          cwd: '/tmp/outside-approved',
          requirement: 'Add tests',
        }),
      ).rejects.toThrow(/outside approved workspaces/)
      expect(store.isPathApproved).toHaveBeenCalledWith('/tmp/outside-approved')
    } finally {
      if (typeof previousNodeEnv === 'string') {
        process.env.NODE_ENV = previousNodeEnv
      } else {
        delete process.env.NODE_ENV
      }
    }
  })

  it('allows task:suggest-title within approved roots', async () => {
    vi.resetModules()

    const previousNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'test'

    try {
      const { handlers, ipcMain } = createIpcHarness()
      vi.doMock('electron', () => ({ app: { getPath: () => process.cwd() }, ipcMain }))

      const store = createApprovedWorkspaceStoreMock({ isPathApproved: true })

      const { registerTaskIpcHandlers } =
        await import('../../../src/contexts/task/presentation/main-ipc/register')
      const { createTaskTitlePort } =
        await import('../../../src/contexts/task/infrastructure/cli/createTaskTitlePort')
      registerTaskIpcHandlers(store, createTaskTitlePort())

      const suggestHandler = handlers.get(IPC_CHANNELS.taskSuggestTitle)
      expect(suggestHandler).toBeTypeOf('function')

      const result = await invokeHandledIpc(suggestHandler, null, {
        provider: 'codex',
        cwd: '/tmp/approved',
        requirement: 'Add tests',
        availableTags: ['feature'],
      })

      expect(store.isPathApproved).toHaveBeenCalledWith('/tmp/approved')
      expect(result).toEqual(
        expect.objectContaining({
          provider: 'codex',
          effectiveModel: null,
          priority: 'medium',
          tags: ['feature'],
        }),
      )
      expect(typeof result?.title).toBe('string')
      expect(result?.title.length).toBeGreaterThan(0)
    } finally {
      if (typeof previousNodeEnv === 'string') {
        process.env.NODE_ENV = previousNodeEnv
      } else {
        delete process.env.NODE_ENV
      }
    }
  })
})
