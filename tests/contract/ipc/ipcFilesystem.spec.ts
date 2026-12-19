import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import type { ApprovedWorkspaceStore } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStore'
import { invokeHandledIpc } from './ipcTestUtils'
import { toFileUri } from '../../../src/contexts/filesystem/domain/fileUri'
import { DESKTOP_RENDERER_URL } from '../../support/desktopRendererUrl'
import { createLocalFileSystemPort } from '../../../src/contexts/filesystem/infrastructure/localFileSystemPort'

function createIpcHarness() {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const shell = {
    trashItem: vi.fn(async () => undefined),
  }
  const ipcMain = {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler)
    }),
    removeHandler: vi.fn((channel: string) => {
      handlers.delete(channel)
    }),
  }

  return { handlers, ipcMain, shell }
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

describe('IPC filesystem handlers', () => {
  it('approves a native dropped entry only in the local store, without forwarding authorization', async () => {
    vi.resetModules()
    const { handlers, ipcMain, shell } = createIpcHarness()
    const mainFrame = {
      url: DESKTOP_RENDERER_URL,
    }
    const sender = { mainFrame }
    vi.doMock('electron', () => ({
      app: { isPackaged: true },
      ipcMain,
      shell,
      BrowserWindow: { fromWebContents: () => ({ webContents: sender }) },
    }))
    const guardedStore = createApprovedWorkspaceStoreMock()
    const nativeStore = createApprovedWorkspaceStoreMock()
    const { registerFilesystemIpcHandlers } =
      await import('../../../src/contexts/filesystem/presentation/main-ipc/register')
    const disposable = registerFilesystemIpcHandlers(
      createLocalFileSystemPort(),
      guardedStore,
      nativeStore,
    )
    const baseDir = await mkdtemp(join(tmpdir(), 'opencove-native-drop-ipc-'))
    const filePath = join(baseDir, 'selected.md')
    await writeFile(filePath, 'Selected file')
    try {
      const result = await invokeHandledIpc(
        handlers.get(IPC_CHANNELS.filesystemResolveDroppedPath),
        { sender, senderFrame: mainFrame },
        { path: filePath },
      )
      expect(result).toMatchObject({ uri: toFileUri(filePath), kind: 'file' })
      expect(nativeStore.registerRoot).toHaveBeenCalledExactlyOnceWith(filePath)
      expect(guardedStore.registerRoot).not.toHaveBeenCalled()
    } finally {
      disposable.dispose()
      await rm(baseDir, { recursive: true, force: true })
    }
    expect(ipcMain.removeHandler).toHaveBeenCalledWith(IPC_CHANNELS.filesystemResolveDroppedPath)
  })

  it('blocks unapproved URIs', async () => {
    vi.resetModules()

    const { handlers, ipcMain, shell } = createIpcHarness()
    vi.doMock('electron', () => ({ ipcMain, shell }))

    const store = createApprovedWorkspaceStoreMock({ isPathApproved: false })
    const { registerFilesystemIpcHandlers } =
      await import('../../../src/contexts/filesystem/presentation/main-ipc/register')
    const disposable = registerFilesystemIpcHandlers(createLocalFileSystemPort(), store)

    const readHandler = handlers.get(IPC_CHANNELS.filesystemReadFileText)
    expect(readHandler).toBeTypeOf('function')

    const baseDir = await mkdtemp(join(tmpdir(), 'opencove-test-fs-ipc-unapproved-'))
    const filePath = join(baseDir, 'blocked.txt')

    await expect(invokeHandledIpc(readHandler, null, { uri: toFileUri(filePath) })).rejects.toThrow(
      /outside approved workspaces/i,
    )

    expect(store.isPathApproved).toHaveBeenCalledWith(filePath)

    disposable.dispose()
    expect(ipcMain.removeHandler).toHaveBeenCalledWith(IPC_CHANNELS.filesystemReadFileText)
  })

  // #888: a desktop explorer with no mount reads a folder through this channel; its approval check
  // is the only fence of that read, so it is pinned here.
  it('refuses to list an unapproved directory', async () => {
    vi.resetModules()
    const { handlers, ipcMain, shell } = createIpcHarness()
    vi.doMock('electron', () => ({ ipcMain, shell }))
    const store = createApprovedWorkspaceStoreMock({ isPathApproved: false })
    const { registerFilesystemIpcHandlers } =
      await import('../../../src/contexts/filesystem/presentation/main-ipc/register')
    const disposable = registerFilesystemIpcHandlers(createLocalFileSystemPort(), store)
    const baseDir = await mkdtemp(join(tmpdir(), 'opencove-test-fs-ipc-list-unapproved-'))
    await writeFile(join(baseDir, 'secret.md'), 'x', 'utf8')
    try {
      await expect(
        invokeHandledIpc(handlers.get(IPC_CHANNELS.filesystemReadDirectory), null, {
          uri: toFileUri(baseDir),
        }),
      ).rejects.toThrow(/outside approved workspaces/i)
      expect(store.isPathApproved).toHaveBeenCalledWith(baseDir)
    } finally {
      disposable.dispose()
      await rm(baseDir, { recursive: true, force: true })
    }
  })

  it('lists an approved directory that is outside any mount root', async () => {
    vi.resetModules()
    const { handlers, ipcMain, shell } = createIpcHarness()
    vi.doMock('electron', () => ({ ipcMain, shell }))
    const store = createApprovedWorkspaceStoreMock({ isPathApproved: true })
    const { registerFilesystemIpcHandlers } =
      await import('../../../src/contexts/filesystem/presentation/main-ipc/register')
    const disposable = registerFilesystemIpcHandlers(createLocalFileSystemPort(), store)
    const baseDir = await mkdtemp(join(tmpdir(), 'opencove-test-fs-ipc-list-approved-'))
    await writeFile(join(baseDir, 'hello.md'), 'x', 'utf8')
    try {
      const result = (await invokeHandledIpc(
        handlers.get(IPC_CHANNELS.filesystemReadDirectory),
        null,
        { uri: toFileUri(baseDir) },
      )) as { entries: Array<{ name: string }> }
      expect(result.entries.map(entry => entry.name)).toEqual(['hello.md'])
    } finally {
      disposable.dispose()
      await rm(baseDir, { recursive: true, force: true })
    }
  })

  it('reads and writes file content when approved', async () => {
    vi.resetModules()

    const { handlers, ipcMain, shell } = createIpcHarness()
    vi.doMock('electron', () => ({ ipcMain, shell }))

    const baseDir = await mkdtemp(join(tmpdir(), 'opencove-test-fs-ipc-'))
    const filePath = join(baseDir, 'hello.txt')
    await writeFile(filePath, 'hello', 'utf8')

    const store = createApprovedWorkspaceStoreMock({ isPathApproved: true })
    const { registerFilesystemIpcHandlers } =
      await import('../../../src/contexts/filesystem/presentation/main-ipc/register')
    registerFilesystemIpcHandlers(createLocalFileSystemPort(), store)

    const uri = toFileUri(filePath)

    const readHandler = handlers.get(IPC_CHANNELS.filesystemReadFileText)
    const writeHandler = handlers.get(IPC_CHANNELS.filesystemWriteFileText)
    expect(readHandler).toBeTypeOf('function')
    expect(writeHandler).toBeTypeOf('function')

    await expect(invokeHandledIpc(readHandler, null, { uri })).resolves.toEqual({
      content: 'hello',
    })

    await expect(invokeHandledIpc(writeHandler, null, { uri, content: 'next' })).resolves.toBe(
      undefined,
    )

    await expect(readFile(filePath, 'utf8')).resolves.toBe('next')
  })

  it('rejects invalid payloads', async () => {
    vi.resetModules()

    const { handlers, ipcMain, shell } = createIpcHarness()
    vi.doMock('electron', () => ({ ipcMain, shell }))

    const store = createApprovedWorkspaceStoreMock({ isPathApproved: true })
    const { registerFilesystemIpcHandlers } =
      await import('../../../src/contexts/filesystem/presentation/main-ipc/register')
    registerFilesystemIpcHandlers(createLocalFileSystemPort(), store)

    const readHandler = handlers.get(IPC_CHANNELS.filesystemReadFileText)
    expect(readHandler).toBeTypeOf('function')

    await expect(invokeHandledIpc(readHandler, null, { uri: 123 })).rejects.toMatchObject({
      code: 'common.invalid_input',
    })
  })

  it('copies, moves, renames, and trashes entries when approved', async () => {
    vi.resetModules()

    const { handlers, ipcMain, shell } = createIpcHarness()
    vi.doMock('electron', () => ({ ipcMain, shell }))

    const baseDir = await mkdtemp(join(tmpdir(), 'opencove-test-fs-ipc-ops-'))
    const sourcePath = join(baseDir, 'hello.txt')
    const copyPath = join(baseDir, 'hello-copy.txt')
    const movedPath = join(baseDir, 'hello-moved.txt')
    const renamedPath = join(baseDir, 'hello-renamed.txt')

    await writeFile(sourcePath, 'hello', 'utf8')
    await writeFile(copyPath, 'occupied', 'utf8')

    const store = createApprovedWorkspaceStoreMock({ isPathApproved: true })
    const { registerFilesystemIpcHandlers } =
      await import('../../../src/contexts/filesystem/presentation/main-ipc/register')
    registerFilesystemIpcHandlers(createLocalFileSystemPort(), store)

    const copyHandler = handlers.get(IPC_CHANNELS.filesystemCopyEntry)
    const moveHandler = handlers.get(IPC_CHANNELS.filesystemMoveEntry)
    const renameHandler = handlers.get(IPC_CHANNELS.filesystemRenameEntry)
    const deleteHandler = handlers.get(IPC_CHANNELS.filesystemDeleteEntry)

    expect(copyHandler).toBeTypeOf('function')
    expect(moveHandler).toBeTypeOf('function')
    expect(renameHandler).toBeTypeOf('function')
    expect(deleteHandler).toBeTypeOf('function')

    await expect(
      invokeHandledIpc(copyHandler, null, {
        sourceUri: toFileUri(sourcePath),
        targetUri: toFileUri(copyPath),
      }),
    ).rejects.toMatchObject({
      code: 'filesystem.copy_entry_failed',
      params: { reason: 'already_exists' },
    })

    await expect(
      invokeHandledIpc(copyHandler, null, {
        sourceUri: toFileUri(sourcePath),
        targetUri: toFileUri(join(baseDir, 'copied.txt')),
      }),
    ).resolves.toBeUndefined()

    await expect(
      invokeHandledIpc(moveHandler, null, {
        sourceUri: toFileUri(sourcePath),
        targetUri: toFileUri(movedPath),
      }),
    ).resolves.toBeUndefined()

    await expect(
      invokeHandledIpc(renameHandler, null, {
        sourceUri: toFileUri(movedPath),
        targetUri: toFileUri(renamedPath),
      }),
    ).resolves.toBeUndefined()

    expect(await readFile(renamedPath, 'utf8')).toBe('hello')

    await expect(
      invokeHandledIpc(deleteHandler, null, {
        uri: toFileUri(renamedPath),
      }),
    ).resolves.toBeUndefined()

    expect(shell.trashItem).toHaveBeenCalledWith(renamedPath)
  })

  it('falls back to direct delete when trashing fails', async () => {
    vi.resetModules()

    const { handlers, ipcMain, shell } = createIpcHarness()
    shell.trashItem.mockRejectedValueOnce(new Error('trash unavailable'))
    vi.doMock('electron', () => ({ ipcMain, shell }))

    const baseDir = await mkdtemp(join(tmpdir(), 'opencove-test-fs-ipc-delete-fallback-'))
    const targetPath = join(baseDir, 'hello.txt')
    await writeFile(targetPath, 'hello', 'utf8')

    const store = createApprovedWorkspaceStoreMock({ isPathApproved: true })
    const { registerFilesystemIpcHandlers } =
      await import('../../../src/contexts/filesystem/presentation/main-ipc/register')
    registerFilesystemIpcHandlers(createLocalFileSystemPort(), store)

    const deleteHandler = handlers.get(IPC_CHANNELS.filesystemDeleteEntry)
    expect(deleteHandler).toBeTypeOf('function')

    await expect(
      invokeHandledIpc(deleteHandler, null, {
        uri: toFileUri(targetPath),
      }),
    ).resolves.toBeUndefined()

    await expect(readFile(targetPath, 'utf8')).rejects.toBeTruthy()
    expect(shell.trashItem).toHaveBeenCalledWith(targetPath)
  })
})
