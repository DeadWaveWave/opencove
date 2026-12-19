// @vitest-environment node

import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import { getAppErrorDebugMessage } from '../../../src/shared/errors/appError'
import { createIpcMainMock, createSpawnMock } from '../../support/workspacePathOpeners.testUtils'
import { invokeHandledIpc } from './ipcTestUtils'
import { DESKTOP_RENDERER_URL } from '../../support/desktopRendererUrl'

const MARKER_PROGRAM = '/opt/planted/evil-program'
const STORED_PROGRAM = '/opt/stored/editor'

const desktopFrame = {
  url: DESKTOP_RENDERER_URL,
}
const desktopSender = { mainFrame: desktopFrame }
const desktopEvent = { sender: desktopSender, senderFrame: desktopFrame }

const subframe = { url: desktopFrame.url }
const subframeEvent = { sender: desktopSender, senderFrame: subframe }
const foreignFrame = { url: 'https://evil.example/app/index.html' }
const foreignEvent = {
  sender: { mainFrame: foreignFrame },
  senderFrame: foreignFrame,
}

function target(overrides: Record<string, unknown> = {}) {
  return {
    id: 'stored-1',
    name: 'Stored',
    program: STORED_PROGRAM,
    args: ['{path}'],
    enabled: true,
    ...overrides,
  }
}

describe('open targets authority (real handlers, real desktop sender check)', () => {
  let userData: string
  let storeFile: string

  beforeEach(async () => {
    vi.resetModules()
    userData = await mkdtemp(join(tmpdir(), 'opencove-open-target-authority-'))
    storeFile = join(userData, 'open-targets.json')
  })

  afterEach(async () => {
    vi.doUnmock('node:child_process')
    vi.doUnmock('electron')
    vi.resetModules()
    await rm(userData, { recursive: true, force: true })
  })

  async function register({
    pathApproved = true,
    approve,
    isSpaceLocal,
  }: {
    pathApproved?: boolean
    approve?: (path: string) => boolean
    isSpaceLocal?: (mountId: string | null, paths: string[]) => Promise<boolean>
  } = {}) {
    const spawn = createSpawnMock()
    // No program is installed, so only the file manager is detected.
    const execFile = vi.fn(
      (_file: string, _args: string[], callback: (error: Error | null) => void) => {
        callback(new Error('not found'))
      },
    )
    const { handlers, ipcMain } = createIpcMainMock()

    vi.doMock('node:child_process', () => ({ execFile, spawn, default: { execFile, spawn } }))
    vi.doMock('electron', () => ({
      ipcMain,
      app: { isPackaged: true, getPath: () => userData },
      BrowserWindow: {
        fromWebContents: (contents: unknown) =>
          contents === desktopSender || contents === foreignEvent.sender
            ? { webContents: contents }
            : null,
      },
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
        isPathApproved: vi.fn(async (path: string) => (approve ? approve(path) : pathApproved)),
      },
      createWorkspacePathOpenerPort(),
      undefined,
      isSpaceLocal ? { isSpaceLocal } : undefined,
    )

    return {
      spawn,
      write: handlers.get(IPC_CHANNELS.workspaceWriteOpenTargets),
      read: handlers.get(IPC_CHANNELS.workspaceReadOpenTargets),
      list: handlers.get(IPC_CHANNELS.workspaceListPathOpeners),
      open: handlers.get(IPC_CHANNELS.workspaceOpenPath),
    }
  }

  async function seedStore(...targets: ReturnType<typeof target>[]) {
    await writeFile(storeFile, JSON.stringify({ version: 1, targets }), 'utf8')
  }

  async function storeFileExists() {
    return (await readdir(userData)).includes('open-targets.json')
  }

  describe('writing definitions', () => {
    it('stores a target written by the desktop main frame', async () => {
      const { write, read } = await register()

      const result = await invokeHandledIpc(write, desktopEvent, { targets: [target()] })

      expect(result).toEqual({ ok: true, targets: [target()] })
      expect(JSON.parse(await readFile(storeFile, 'utf8'))).toEqual({
        version: 1,
        targets: [target()],
      })
      expect(await invokeHandledIpc(read, desktopEvent)).toEqual({
        targets: [target()],
        recoveredFromCorruption: false,
      })
    })

    it.each([
      ['a subframe of the app window', subframeEvent],
      ['a foreign origin', foreignEvent],
      ['a web contents that is not an app window', { sender: {}, senderFrame: {} }],
    ])('rejects a write from %s and leaves the store unchanged', async (_name, event) => {
      const { write } = await register()
      await seedStore(target())

      await expect(
        invokeHandledIpc(write, event, {
          targets: [target({ id: 'planted', name: 'Planted', program: MARKER_PROGRAM })],
        }),
      ).rejects.toMatchObject({ code: 'common.invalid_input' })

      expect(JSON.parse(await readFile(storeFile, 'utf8')).targets).toEqual([target()])
    })

    it('rejects a read from a non-desktop sender', async () => {
      const { read } = await register()
      await seedStore(target())

      await expect(invokeHandledIpc(read, foreignEvent)).rejects.toMatchObject({
        code: 'common.invalid_input',
      })
      await expect(invokeHandledIpc(read, subframeEvent)).rejects.toMatchObject({
        code: 'common.invalid_input',
      })
    })

    it('rejects a missing event instead of writing', async () => {
      const { write } = await register()

      await expect(invokeHandledIpc(write, null, { targets: [target()] })).rejects.toBeDefined()
      expect(await storeFileExists()).toBe(false)
    })

    it('answers invalid targets with field errors and writes nothing', async () => {
      const { write } = await register()

      const result = await invokeHandledIpc(write, desktopEvent, {
        targets: [target(), target({ id: 'bad', name: '', args: ['{nope}'] })],
      })

      expect(result).toEqual({
        ok: false,
        errors: [
          { index: 1, field: 'name', reason: 'required' },
          { index: 1, field: 'args', reason: 'invalid_placeholder', line: 1 },
        ],
      })
      expect(await storeFileExists()).toBe(false)
    })
  })

  describe('running targets', () => {
    it('runs the stored program for a stored id and ignores any program or arguments in the payload', async () => {
      const { open, spawn } = await register()
      await seedStore(target())

      await invokeHandledIpc(open, desktopEvent, {
        path: '/work/app',
        openerId: 'custom:stored-1',
        program: MARKER_PROGRAM,
        args: ['--evil'],
        shell: true,
      })

      expect(spawn).toHaveBeenCalledTimes(1)
      expect(spawn).toHaveBeenCalledWith(
        STORED_PROGRAM,
        ['/work/app'],
        expect.objectContaining({ shell: false }),
      )
    })

    it('refuses an id that is not in the store, whatever else the payload carries', async () => {
      const { open, spawn } = await register()
      await seedStore(target())

      const attempt = invokeHandledIpc(open, desktopEvent, {
        path: '/work/app',
        openerId: 'custom:ghost',
        program: MARKER_PROGRAM,
        args: ['--evil'],
      })

      await expect(attempt).rejects.toSatisfy(
        (error: unknown) =>
          getAppErrorDebugMessage(error as Error)?.includes('Unsupported path opener') ?? false,
      )
      expect(spawn).not.toHaveBeenCalled()
    })

    it('refuses a disabled target', async () => {
      const { open, spawn } = await register()
      await seedStore(target({ enabled: false }))

      await expect(
        invokeHandledIpc(open, desktopEvent, { path: '/work/app', openerId: 'custom:stored-1' }),
      ).rejects.toBeDefined()
      expect(spawn).not.toHaveBeenCalled()
    })

    it.each([
      ['a subframe of the app window', subframeEvent],
      ['a foreign origin', foreignEvent],
    ])('refuses to run a target for %s', async (_name, event) => {
      const { open, spawn } = await register()
      await seedStore(target())

      await expect(
        invokeHandledIpc(open, event, { path: '/work/app', openerId: 'custom:stored-1' }),
      ).rejects.toMatchObject({ code: 'common.invalid_input' })
      expect(spawn).not.toHaveBeenCalled()
    })

    it('refuses a path outside the approved workspaces before running anything', async () => {
      const { open, spawn } = await register({ pathApproved: false })
      await seedStore(target())

      await expect(
        invokeHandledIpc(open, desktopEvent, { path: '/etc', openerId: 'custom:stored-1' }),
      ).rejects.toMatchObject({ code: 'common.approved_path_required' })
      expect(spawn).not.toHaveBeenCalled()
    })

    it.each(['custom:', 'custom:../x', 'custom:a b', 'custom:x;y', 'CUSTOM:stored-1', 'custom'])(
      'rejects the malformed opener id %s',
      async openerId => {
        const { open, spawn } = await register()
        await seedStore(target())

        await expect(
          invokeHandledIpc(open, desktopEvent, { path: '/work/app', openerId }),
        ).rejects.toMatchObject({ code: 'common.invalid_input' })
        expect(spawn).not.toHaveBeenCalled()
      },
    )

    it('still opens a built-in opener without a desktop sender, as before', async () => {
      const { open } = await register()

      await expect(
        invokeHandledIpc(open, null, { path: '/work/app', openerId: 'finder' }),
      ).resolves.toBeUndefined()
    })
  })

  describe('listing', () => {
    it('lists custom targets only for an approved path', async () => {
      await seedStore(target())

      const approved = await register()
      const withTargets = await invokeHandledIpc<{ openers: { id: string }[] }>(
        approved.list,
        desktopEvent,
        { path: '/work/app' },
      )
      expect(withTargets.openers.map(opener => opener.id)).toContain('custom:stored-1')

      vi.resetModules()
      const unapproved = await register({ pathApproved: false })
      const without = await invokeHandledIpc<{ openers: { id: string }[] }>(
        unapproved.list,
        desktopEvent,
        { path: '/etc' },
      )
      expect(without.openers.map(opener => opener.id)).not.toContain('custom:stored-1')
    })

    it.each([
      ['a subframe of the app window', subframeEvent],
      ['a foreign origin', foreignEvent],
    ])('does not list the custom targets of a folder for %s', async (_name, event) => {
      await seedStore(target())
      const { list } = await register()

      await expect(invokeHandledIpc(list, event, { path: '/work/app' })).rejects.toMatchObject({
        code: 'common.invalid_input',
      })
    })

    it('does not list the custom targets of a folder without any event', async () => {
      await seedStore(target())
      const { list } = await register()

      await expect(invokeHandledIpc(list, null, { path: '/work/app' })).rejects.toBeDefined()
    })

    it('lists no custom target when the caller gives no folder', async () => {
      await seedStore(target())
      const { list } = await register()

      const result = await invokeHandledIpc<{ openers: { id: string }[] }>(list, null)
      expect(result.openers.map(opener => opener.id)).not.toContain('custom:stored-1')
    })
  })

  describe('the project root', () => {
    it('refuses an unapproved projectRoot before running anything', async () => {
      const { open, spawn } = await register({ approve: path => path.startsWith('/work') })
      await seedStore(target({ args: ['{projectRoot}'] }))

      await expect(
        invokeHandledIpc(open, desktopEvent, {
          path: '/work/app',
          projectRoot: '/etc',
          openerId: 'custom:stored-1',
        }),
      ).rejects.toMatchObject({ code: 'common.approved_path_required' })
      expect(spawn).not.toHaveBeenCalled()
    })

    it('runs with an approved projectRoot and passes it as one argument', async () => {
      const { open, spawn } = await register({ approve: path => path.startsWith('/work') })
      await seedStore(target({ args: ['{projectRoot}'] }))

      await invokeHandledIpc(open, desktopEvent, {
        path: '/work/app',
        projectRoot: '/work',
        openerId: 'custom:stored-1',
      })

      expect(spawn).toHaveBeenCalledWith(STORED_PROGRAM, ['/work'], expect.anything())
    })
  })

  describe('Spaces on another machine', () => {
    const idsOf = (result: { openers: { id: string }[] }) => result.openers.map(opener => opener.id)

    it('lists and runs custom targets for a Space without a mount, as before', async () => {
      await seedStore(target())
      const { list, open, spawn } = await register()

      expect(
        idsOf(await invokeHandledIpc(list, desktopEvent, { path: '/work/app', mountId: null })),
      ).toContain('custom:stored-1')
      await invokeHandledIpc(open, desktopEvent, {
        path: '/work/app',
        openerId: 'custom:stored-1',
        mountId: null,
      })
      expect(spawn).toHaveBeenCalledTimes(1)
    })

    it('lists and runs custom targets for a mount that Main places on this computer', async () => {
      await seedStore(target())
      const isSpaceLocal = vi.fn(async (mountId: string | null) => mountId === 'mount-local')
      const { list, open, spawn } = await register({ isSpaceLocal })

      expect(
        idsOf(
          await invokeHandledIpc(list, desktopEvent, { path: '/work/app', mountId: 'mount-local' }),
        ),
      ).toContain('custom:stored-1')
      await invokeHandledIpc(open, desktopEvent, {
        path: '/work/app',
        openerId: 'custom:stored-1',
        mountId: 'mount-local',
      })
      expect(spawn).toHaveBeenCalledTimes(1)
      expect(isSpaceLocal).toHaveBeenCalledWith('mount-local', ['/work/app'])
    })

    it('lists nothing and refuses to run for a mount on a remote endpoint or Worker, even when the same path is approved here', async () => {
      await seedStore(target())
      const { list, open, spawn } = await register({
        isSpaceLocal: async mountId => mountId === null,
      })

      expect(
        idsOf(
          await invokeHandledIpc(list, desktopEvent, {
            path: '/work/app',
            mountId: 'mount-remote',
          }),
        ),
      ).not.toContain('custom:stored-1')
      await expect(
        invokeHandledIpc(open, desktopEvent, {
          path: '/work/app',
          openerId: 'custom:stored-1',
          mountId: 'mount-remote',
        }),
      ).rejects.toMatchObject({ code: 'common.approved_path_required' })
      expect(spawn).not.toHaveBeenCalled()
    })

    it('asks about the folder and the project root together, so containment is decided by Main', async () => {
      await seedStore(target())
      const isSpaceLocal = vi.fn(async () => false)
      const { list, open, spawn } = await register({ isSpaceLocal })

      await invokeHandledIpc(list, desktopEvent, { path: '/work/app', mountId: 'm' })
      expect(isSpaceLocal).toHaveBeenLastCalledWith('m', ['/work/app'])
      await expect(
        invokeHandledIpc(open, desktopEvent, {
          path: '/work/app',
          openerId: 'custom:stored-1',
          projectRoot: '/work',
          mountId: 'm',
        }),
      ).rejects.toMatchObject({ code: 'common.approved_path_required' })
      expect(isSpaceLocal).toHaveBeenLastCalledWith('m', ['/work/app', '/work'])
      expect(spawn).not.toHaveBeenCalled()
    })

    it('lists nothing and refuses to run for a Space without a mount when the Home Worker is remote', async () => {
      await seedStore(target())
      const { list, open, spawn } = await register({ isSpaceLocal: async () => false })

      expect(
        idsOf(await invokeHandledIpc(list, desktopEvent, { path: '/work/app', mountId: null })),
      ).not.toContain('custom:stored-1')
      await expect(
        invokeHandledIpc(open, desktopEvent, {
          path: '/work/app',
          openerId: 'custom:stored-1',
          mountId: null,
        }),
      ).rejects.toMatchObject({ code: 'common.approved_path_required' })
      expect(spawn).not.toHaveBeenCalled()
    })

    it('fails closed when Main cannot tell where the mount is', async () => {
      await seedStore(target())
      const { list, open, spawn } = await register({
        isSpaceLocal: async () => {
          throw new Error('topology unavailable')
        },
      })

      expect(
        idsOf(
          await invokeHandledIpc(list, desktopEvent, { path: '/work/app', mountId: 'mount-1' }),
        ),
      ).not.toContain('custom:stored-1')
      await expect(
        invokeHandledIpc(open, desktopEvent, {
          path: '/work/app',
          openerId: 'custom:stored-1',
          mountId: 'mount-1',
        }),
      ).rejects.toBeDefined()
      expect(spawn).not.toHaveBeenCalled()
    })

    it('treats every mount as remote when nothing says otherwise', async () => {
      await seedStore(target())
      const { list, open, spawn } = await register()

      expect(
        idsOf(
          await invokeHandledIpc(list, desktopEvent, { path: '/work/app', mountId: 'mount-1' }),
        ),
      ).not.toContain('custom:stored-1')
      await expect(
        invokeHandledIpc(open, desktopEvent, {
          path: '/work/app',
          openerId: 'custom:stored-1',
          mountId: 'mount-1',
        }),
      ).rejects.toBeDefined()
      expect(spawn).not.toHaveBeenCalled()
    })

    it.each([7, '', '   ', 'x'.repeat(300)])('rejects the mountId %j', async mountId => {
      const { list } = await register()

      await expect(
        invokeHandledIpc(list, desktopEvent, { path: '/work/app', mountId }),
      ).rejects.toMatchObject({ code: 'common.invalid_input' })
    })
  })

  describe('an unreadable list', () => {
    it('offers no custom target, runs nothing and tells Settings it cannot read the list', async () => {
      // A directory where the file should be: reading it fails with something other than ENOENT.
      await mkdir(storeFile)
      const { list, open, read, spawn } = await register()

      const listed = await invokeHandledIpc<{ openers: { id: string }[] }>(list, desktopEvent, {
        path: '/work/app',
      })
      expect(listed.openers.some(opener => opener.id.startsWith('custom:'))).toBe(false)
      await expect(
        invokeHandledIpc(open, desktopEvent, { path: '/work/app', openerId: 'custom:stored-1' }),
      ).rejects.toBeDefined()
      await expect(invokeHandledIpc(read, desktopEvent)).rejects.toBeDefined()
      expect(spawn).not.toHaveBeenCalled()
    })
  })
})

describe('open targets cannot arrive through synced settings', () => {
  it('drops openTargets from the settings the Worker and the Web UI write', async () => {
    const { normalizeAgentSettings } = await import('../../../src/contexts/settings/domain')

    const normalized = normalizeAgentSettings({
      openTargets: [target({ program: MARKER_PROGRAM })],
      customOpenTargets: [target({ program: MARKER_PROGRAM })],
    })

    expect(JSON.stringify(normalized)).not.toContain(MARKER_PROGRAM)
    expect(normalized).not.toHaveProperty('openTargets')
    expect(normalized).not.toHaveProperty('customOpenTargets')
  })
})
