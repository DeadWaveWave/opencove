import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import {
  createIpcMainMock,
  createSpawnMock,
  restorePlatform,
} from '../../support/workspacePathOpeners.testUtils'
import { invokeHandledIpc } from './ipcTestUtils'

describe('workspace path openers IPC on Windows', () => {
  const originalPlatform = process.platform

  afterEach(() => {
    restorePlatform(originalPlatform)
  })

  it('lists available openers and launches editors through cmd start', async () => {
    Object.defineProperty(process, 'platform', {
      value: 'win32',
      configurable: true,
    })

    const availableCommands = new Set(['wt', 'code'])
    const execFile = vi.fn(
      (
        file: string,
        args: string[],
        callback: (error: Error | null, stdout?: string, stderr?: string) => void,
      ) => {
        if (file !== 'where.exe') {
          callback(new Error(`Unexpected command: ${file}`))
          return
        }

        const command = args[0]
        if (availableCommands.has(command)) {
          callback(null, `${command}.exe`, '')
          return
        }

        callback(new Error(`Command not found: ${command}`))
      },
    )

    const spawn = createSpawnMock()
    const { handlers, ipcMain } = createIpcMainMock()

    vi.doMock('node:child_process', () => ({ execFile, spawn, default: { execFile, spawn } }))
    vi.doMock('electron', () => ({
      ipcMain,
      clipboard: { writeText: vi.fn() },
      dialog: { showOpenDialog: vi.fn() },
      shell: { openPath: vi.fn(async () => '') },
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
        { id: 'finder', label: 'Explorer' },
        { id: 'terminal', label: 'Windows Terminal' },
        { id: 'vscode', label: 'VS Code' },
      ],
    })

    const targetPath = 'C:\\Users\\deadwave\\project'
    await expect(
      invokeHandledIpc(openHandler, null, { path: targetPath, openerId: 'vscode' }),
    ).resolves.toBeUndefined()

    expect(spawn).toHaveBeenCalledWith(
      'cmd.exe',
      ['/C', 'start', '', '/D', targetPath, 'code', targetPath],
      expect.objectContaining({ detached: true, stdio: 'ignore', windowsHide: false }),
    )
  })
  async function registerWithCommands(
    availableCommands: Set<string>,
    accessiblePaths: Set<string> = new Set(),
  ) {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.stubEnv('ProgramFiles', 'C:\\Program Files')
    vi.stubEnv('LOCALAPPDATA', 'C:\\Users\\deadwave\\AppData\\Local')

    const execFile = vi.fn(
      (
        file: string,
        args: string[],
        callback: (error: Error | null, stdout?: string, stderr?: string) => void,
      ) => {
        if (file === 'where.exe' && availableCommands.has(args[0])) {
          callback(null, `${args[0]}`, '')
          return
        }

        callback(new Error(`Command not found: ${args[0]}`))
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
      spawn,
      listHandler: handlers.get(IPC_CHANNELS.workspaceListPathOpeners),
      openHandler: handlers.get(IPC_CHANNELS.workspaceOpenPath),
    }
  }

  it('lists WezTerm after the primary terminal and opens it in the folder', async () => {
    const { listHandler, openHandler, spawn } = await registerWithCommands(
      new Set(['wt', 'wezterm-gui.exe', 'wezterm.exe']),
    )

    expect(await invokeHandledIpc(listHandler)).toEqual({
      openers: [
        { id: 'finder', label: 'Explorer' },
        { id: 'terminal', label: 'Windows Terminal' },
        { id: 'wezterm', label: 'WezTerm' },
      ],
    })

    const targetPath = 'C:\\Users\\deadwave\\project'
    await invokeHandledIpc(openHandler, null, { path: targetPath, openerId: 'wezterm' })

    expect(spawn).toHaveBeenCalledWith(
      'cmd.exe',
      ['/C', 'start', '', '/D', targetPath, 'wezterm-gui.exe', 'start', '--cwd', targetPath],
      expect.objectContaining({ detached: true, stdio: 'ignore' }),
    )
  })

  it('prefers wezterm-gui.exe, then wezterm.exe, then wezterm', async () => {
    const { openHandler, spawn } = await registerWithCommands(new Set(['wezterm']))

    await invokeHandledIpc(openHandler, null, {
      path: 'C:\\p',
      openerId: 'wezterm',
    })

    expect(spawn).toHaveBeenCalledWith(
      'cmd.exe',
      ['/C', 'start', '', '/D', 'C:\\p', 'wezterm', 'start', '--cwd', 'C:\\p'],
      expect.anything(),
    )
  })

  it('finds a per-machine WezTerm install that is not on PATH', async () => {
    const installed = 'C:\\Users\\deadwave\\AppData\\Local\\Programs\\WezTerm\\wezterm-gui.exe'
    const { listHandler, openHandler, spawn } = await registerWithCommands(
      new Set(),
      new Set([installed]),
    )

    expect(await invokeHandledIpc(listHandler)).toEqual({
      openers: [
        { id: 'finder', label: 'Explorer' },
        { id: 'wezterm', label: 'WezTerm' },
      ],
    })

    await invokeHandledIpc(openHandler, null, { path: 'C:\\p', openerId: 'wezterm' })
    expect(spawn).toHaveBeenCalledWith(
      'cmd.exe',
      ['/C', 'start', '', '/D', 'C:\\p', installed, 'start', '--cwd', 'C:\\p'],
      expect.anything(),
    )
  })

  it('finds the machine-wide WezTerm install under Program Files', async () => {
    const installed = 'C:\\Program Files\\WezTerm\\wezterm-gui.exe'
    const { listHandler } = await registerWithCommands(new Set(), new Set([installed]))

    expect(await invokeHandledIpc(listHandler)).toEqual({
      openers: [
        { id: 'finder', label: 'Explorer' },
        { id: 'wezterm', label: 'WezTerm' },
      ],
    })
  })

  it('does not list WezTerm when it is not installed', async () => {
    const { listHandler } = await registerWithCommands(new Set(['wt']))

    expect(await invokeHandledIpc(listHandler)).toEqual({
      openers: [
        { id: 'finder', label: 'Explorer' },
        { id: 'terminal', label: 'Windows Terminal' },
      ],
    })
  })
})
