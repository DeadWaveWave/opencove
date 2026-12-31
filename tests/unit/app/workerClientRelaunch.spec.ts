import { dirname } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'

const electron = vi.hoisted(() => {
  const handlers = new Map<string, () => Promise<unknown>>()
  return {
    handlers,
    app: { isPackaged: true, getPath: () => '/profile', relaunch: vi.fn(), exit: vi.fn() },
    ipcMain: {
      handle: (channel: string, handler: () => Promise<unknown>) => handlers.set(channel, handler),
      removeHandler: (channel: string) => handlers.delete(channel),
    },
  }
})
vi.mock('electron', () => electron)
vi.mock('../../../src/app/main/worker/homeWorkerConfigurationRouter', () => ({
  createHomeWorkerConfigurationRouter: () => ({}),
}))

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('the restart after a change of the Home Worker', () => {
  it('starts the AppImage file, because its mount ends with this process', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('APPIMAGE', '/apps/OpenCove.AppImage')
    vi.stubEnv('APPDIR', dirname(process.execPath))
    const { registerWorkerClientIpcHandlers } =
      await import('../../../src/app/main/ipc/registerWorkerClientIpcHandlers')
    const registration = registerWorkerClientIpcHandlers()
    try {
      await electron.handlers.get(IPC_CHANNELS.workerClientRelaunch)!()

      expect(electron.app.relaunch).toHaveBeenCalledExactlyOnceWith({
        execPath: '/apps/OpenCove.AppImage',
        args: process.argv.slice(1),
      })
      expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(0)
    } finally {
      registration.dispose()
    }
  })
})
