import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import { approvePath } from '@contexts/filesystem/presentation/main-ipc/approvePath'
import { createLocalFileSystemPort } from '@contexts/filesystem/infrastructure/localFileSystemPort'
import { DESKTOP_RENDERER_URL } from '../../support/desktopRendererUrl'

const electron = vi.hoisted(() => ({ fromWebContents: vi.fn() }))
const os = vi.hoisted(() => ({ home: '/nonexistent-home' }))
vi.mock('node:os', async importOriginal => {
  const actual = await importOriginal<typeof import('node:os')>()
  const homedir = () => os.home
  return { ...actual, homedir, default: { ...actual, homedir } }
})
vi.mock('electron', () => ({
  app: { isPackaged: true },
  BrowserWindow: { fromWebContents: electron.fromWebContents },
}))

describe('main-owned file path consent', () => {
  let root: string
  const store = { isPathApproved: vi.fn(), registerRoot: vi.fn() }
  const showMessageBox = vi.fn()
  const readLanguage = vi.fn(async () => 'en')
  const deps = { fileSystem: createLocalFileSystemPort(), showMessageBox, readLanguage }
  const mainFrame = {
    url: DESKTOP_RENDERER_URL,
  }
  const webContents = { mainFrame }
  const owner = { webContents }
  const event = { sender: webContents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent
  beforeEach(async () => {
    vi.resetAllMocks()
    vi.stubEnv('OPENCOVE_TEST_PATH_CONSENT', '')
    electron.fromWebContents.mockReturnValue(owner)
    store.isPathApproved.mockResolvedValue(false)
    readLanguage.mockResolvedValue('en')
    root = await mkdtemp(join(tmpdir(), 'opencove-consent-'))
    await writeFile(join(root, 'note.md'), 'Note')
    await mkdir(join(root, 'folder'))
  })
  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })
  const uri = (path: string) => ({ uri: pathToFileURL(path).href })

  it.each(['subframe', 'foreign-url', 'no-owner'])(
    'rejects %s before reading or granting access',
    async invalid => {
      const wrong = { ...event }
      if (invalid === 'subframe') {
        Object.assign(wrong, { senderFrame: { ...mainFrame } })
      }
      if (invalid === 'foreign-url') {
        Object.assign(wrong, { sender: { mainFrame: { url: 'https://example.com' } } })
      }
      if (invalid === 'no-owner') {
        electron.fromWebContents.mockReturnValue(null)
      }
      await expect(
        approvePath(wrong, uri(join(root, 'note.md')), store, deps),
      ).rejects.toMatchObject({ code: 'common.invalid_input' })
      expect(store.isPathApproved).not.toHaveBeenCalled()
      expect(store.registerRoot).not.toHaveBeenCalled()
      expect(showMessageBox).not.toHaveBeenCalled()
    },
  )
  it.each([
    ['file', 0],
    ['folder', 1],
    ['cancel', 2],
  ] as const)('honours the native %s decision', async (choice, response) => {
    showMessageBox.mockResolvedValue({ response })
    const path = join(root, 'note.md')
    const result = await approvePath(event, uri(path), store, deps)
    expect(showMessageBox).toHaveBeenCalledExactlyOnceWith(
      owner,
      expect.objectContaining({
        message: 'Allow OpenCove to open this file?',
        detail: `${path}\n\nFolder: ${root}`,
        defaultId: 0,
        cancelId: 2,
        buttons: ['Open this file', `Allow access to folder “${basename(root)}”`, 'Cancel'],
      }),
    )
    if (choice === 'cancel') {
      expect(result).toEqual({ status: 'cancelled' })
      expect(store.registerRoot).not.toHaveBeenCalled()
    } else {
      expect(result).toMatchObject({ status: 'approved', stat: { ...uri(path), kind: 'file' } })
      expect(store.registerRoot).toHaveBeenCalledExactlyOnceWith(choice === 'file' ? path : root)
    }
  })
  it.each(['dialog', 'stub'] as const)(
    'never offers the home folder for a file directly in it (%s)',
    async mode => {
      os.home = root
      try {
        const path = join(root, 'note.md')
        if (mode === 'stub') {
          vi.stubEnv('OPENCOVE_TEST_PATH_CONSENT', 'folder')
          await expect(approvePath(event, uri(path), store, deps)).resolves.toEqual({
            status: 'cancelled',
          })
        } else {
          showMessageBox.mockResolvedValue({ response: 1 })
          await expect(approvePath(event, uri(path), store, deps)).resolves.toEqual({
            status: 'cancelled',
          })
          expect(showMessageBox).toHaveBeenCalledExactlyOnceWith(
            owner,
            expect.objectContaining({
              detail: path,
              buttons: ['Open this file', 'Cancel'],
              cancelId: 1,
            }),
          )
        }
        expect(store.registerRoot).not.toHaveBeenCalled()
      } finally {
        os.home = '/nonexistent-home'
      }
    },
  )
  it('localises directory consent from main settings', async () => {
    readLanguage.mockResolvedValue('zh-CN')
    showMessageBox.mockResolvedValue({ response: 0 })
    const path = join(root, 'folder')
    await expect(approvePath(event, uri(path), store, deps)).resolves.toMatchObject({
      status: 'approved',
      stat: { kind: 'directory' },
    })
    expect(showMessageBox).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        detail: path,
        buttons: ['允许访问此文件夹并打开', '取消'],
        cancelId: 1,
      }),
    )
    expect(store.registerRoot).toHaveBeenCalledExactlyOnceWith(path)
  })
  it('skips consent for an already approved path', async () => {
    store.isPathApproved.mockResolvedValue(true)
    await expect(
      approvePath(event, uri(join(root, 'note.md')), store, deps),
    ).resolves.toMatchObject({ status: 'approved' })
    expect(showMessageBox).not.toHaveBeenCalled()
    expect(store.registerRoot).not.toHaveBeenCalled()
  })
  it('reports a missing path before showing consent', async () => {
    await expect(approvePath(event, uri(join(root, 'missing')), store, deps)).rejects.toMatchObject(
      { code: 'filesystem.stat_failed', params: { reason: 'not_found' } },
    )
    expect(showMessageBox).not.toHaveBeenCalled()
    expect(store.registerRoot).not.toHaveBeenCalled()
  })
  it.each(['relative', 'https://example.com/a', 'file:///tmp/bad%00name', 'file://foreign/path'])(
    'rejects invalid local URI %s',
    async value => {
      await expect(approvePath(event, { uri: value }, store, deps)).rejects.toMatchObject({
        code: 'common.invalid_input',
      })
      expect(store.registerRoot).not.toHaveBeenCalled()
      expect(showMessageBox).not.toHaveBeenCalled()
    },
  )
  it('only permits the environment stub in tests', async () => {
    vi.stubEnv('OPENCOVE_TEST_PATH_CONSENT', 'file')
    await expect(
      approvePath(event, uri(join(root, 'note.md')), store, deps),
    ).resolves.toMatchObject({ status: 'approved' })
    expect(showMessageBox).not.toHaveBeenCalled()
    vi.stubEnv('NODE_ENV', 'production')
    showMessageBox.mockResolvedValue({ response: 2 })
    await expect(approvePath(event, uri(join(root, 'note.md')), store, deps)).resolves.toEqual({
      status: 'cancelled',
    })
    expect(showMessageBox).toHaveBeenCalledOnce()
  })
})
