import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import {
  createIpcMainMock,
  createSpawnMock,
  restorePlatform,
} from '../../support/workspacePathOpeners.testUtils'
import { invokeHandledIpc } from './ipcTestUtils'

describe('workspace path openers IPC on macOS', () => {
  const originalPlatform = process.platform

  afterEach(() => {
    restorePlatform(originalPlatform)
  })

  it('lists installed openers and opens paths with resolved aliases', async () => {
    Object.defineProperty(process, 'platform', {
      value: 'darwin',
      configurable: true,
    })

    const installedApplications = new Set(['Visual Studio Code', 'Cursor', 'PyCharm CE'])
    const execFile = vi.fn(
      (
        file: string,
        args: string[],
        callback: (error: Error | null, stdout?: string, stderr?: string) => void,
      ) => {
        if (file !== 'open') {
          callback(new Error(`Unexpected command: ${file}`))
          return
        }

        if (args[0] === '-Ra') {
          const application = args[1]
          if (installedApplications.has(application)) {
            callback(null, '', '')
            return
          }

          callback(new Error(`Application not found: ${application}`))
          return
        }

        callback(null, '', '')
      },
    )

    const spawn = createSpawnMock()
    const { handlers, ipcMain } = createIpcMainMock()
    const shellOpenPath = vi.fn(async () => '')

    vi.doMock('node:child_process', () => ({ execFile, spawn, default: { execFile, spawn } }))
    vi.doMock('electron', () => ({
      ipcMain,
      clipboard: { writeText: vi.fn() },
      dialog: { showOpenDialog: vi.fn() },
      shell: { openPath: shellOpenPath },
    }))

    const store = {
      registerRoot: vi.fn(async () => undefined),
      isPathApproved: vi.fn(async () => true),
    }

    const { registerWorkspaceIpcHandlers } =
      await import('../../../src/contexts/workspace/presentation/main-ipc/register')

    const { createWorkspacePathOpenerPort } =
      await import('../../../src/contexts/workspace/infrastructure/openers/createWorkspacePathOpenerPort')

    registerWorkspaceIpcHandlers(store, createWorkspacePathOpenerPort())

    const listHandler = handlers.get(IPC_CHANNELS.workspaceListPathOpeners)
    const openHandler = handlers.get(IPC_CHANNELS.workspaceOpenPath)
    expect(listHandler).toBeTypeOf('function')
    expect(openHandler).toBeTypeOf('function')

    expect(await invokeHandledIpc(listHandler)).toEqual({
      openers: [
        { id: 'finder', label: 'Finder' },
        { id: 'vscode', label: 'VS Code' },
        { id: 'cursor', label: 'Cursor' },
        { id: 'pycharm', label: 'PyCharm' },
      ],
    })

    const targetPath = '/tmp/cove-approved-workspace/project'
    await expect(
      invokeHandledIpc(openHandler, null, { path: targetPath, openerId: 'pycharm' }),
    ).resolves.toBeUndefined()

    expect(store.isPathApproved).toHaveBeenCalledWith(targetPath)
    expect(shellOpenPath).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
    expect(
      execFile.mock.calls.some(
        ([file, args]) =>
          file === 'open' &&
          Array.isArray(args) &&
          args[0] === '-a' &&
          args[1] === 'PyCharm CE' &&
          args[2] === targetPath,
      ),
    ).toBe(true)
  })
  async function registerWithApplications(
    installedApplications: Set<string>,
    accessiblePaths: Set<string> = new Set(),
  ) {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })

    const execFile = vi.fn(
      (
        file: string,
        args: string[],
        callback: (error: Error | null, stdout?: string, stderr?: string) => void,
      ) => {
        if (file === 'open' && args[0] === '-Ra' && !installedApplications.has(args[1])) {
          callback(new Error(`Application not found: ${args[1]}`))
          return
        }

        callback(null, '', '')
      },
    )
    const access = vi.fn(async (path: string) => {
      if (!accessiblePaths.has(path)) {
        throw new Error(`ENOENT: ${path}`)
      }
    })
    const spawn = createSpawnMock()
    const { handlers, ipcMain } = createIpcMainMock()

    vi.doMock('node:child_process', () => ({ execFile, spawn, default: { execFile, spawn } }))
    vi.doMock('node:fs/promises', async importOriginal => {
      const original = await importOriginal<typeof import('node:fs/promises')>()
      return { ...original, access, default: { ...original, access } }
    })
    vi.doMock('electron', () => ({
      ipcMain,
      clipboard: { writeText: vi.fn() },
      dialog: { showOpenDialog: vi.fn() },
      shell: { openPath: vi.fn(async () => '') },
    }))

    const { registerWorkspaceIpcHandlers } =
      await import('../../../src/contexts/workspace/presentation/main-ipc/register')

    const { createWorkspacePathOpenerPort } =
      await import('../../../src/contexts/workspace/infrastructure/openers/createWorkspacePathOpenerPort')
    registerWorkspaceIpcHandlers(
      {
        registerRoot: vi.fn(async () => undefined),
        isPathApproved: vi.fn(async () => true),
      },
      createWorkspacePathOpenerPort(),
    )

    return {
      execFile,
      spawn,
      listHandler: handlers.get(IPC_CHANNELS.workspaceListPathOpeners),
      openHandler: handlers.get(IPC_CHANNELS.workspaceOpenPath),
    }
  }

  it('opens a new WezTerm window in the folder, even when WezTerm is already running', async () => {
    const { execFile, listHandler, openHandler } = await registerWithApplications(
      new Set(['WezTerm', 'iTerm']),
    )

    expect(await invokeHandledIpc(listHandler)).toEqual({
      openers: [
        { id: 'finder', label: 'Finder' },
        { id: 'iterm', label: 'iTerm' },
        { id: 'wezterm', label: 'WezTerm' },
      ],
    })

    const targetPath = '/Users/deadwave/project'
    await invokeHandledIpc(openHandler, null, { path: targetPath, openerId: 'wezterm' })

    expect(execFile).toHaveBeenCalledWith(
      'open',
      ['-na', 'WezTerm', '--args', 'start', '--cwd', targetPath],
      expect.any(Function),
    )
  })

  it('falls back to the WezTerm binary inside the app bundle', async () => {
    const binary = '/Applications/WezTerm.app/Contents/MacOS/wezterm-gui'
    const { listHandler, openHandler, spawn } = await registerWithApplications(
      new Set(),
      new Set([binary]),
    )

    expect(await invokeHandledIpc(listHandler)).toEqual({
      openers: [
        { id: 'finder', label: 'Finder' },
        { id: 'wezterm', label: 'WezTerm' },
      ],
    })

    await invokeHandledIpc(openHandler, null, { path: '/p', openerId: 'wezterm' })
    expect(spawn).toHaveBeenCalledWith(
      binary,
      ['start', '--cwd', '/p'],
      expect.objectContaining({ detached: true, stdio: 'ignore' }),
    )
  })

  it('does not list WezTerm when it is not installed', async () => {
    const { listHandler } = await registerWithApplications(new Set(['iTerm']))

    expect(await invokeHandledIpc(listHandler)).toEqual({
      openers: [
        { id: 'finder', label: 'Finder' },
        { id: 'iterm', label: 'iTerm' },
      ],
    })
  })
})
