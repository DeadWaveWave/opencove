// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import { invokeHandledIpc } from './ipcTestUtils'

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
}))
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/opencove-user-data' },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  },
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// #999: a read whose time ran out said that OpenCove "could not confirm the operation".
it.each([
  ['query', { code: 'worker.request_timeout', details: { reason: 'read_timeout' } }],
  ['command', { code: 'common.unexpected', details: { reason: 'transportFailure' } }],
] as const)('says of a %s without an answer what is known', async (kind, expected) => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'fetch',
    (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) =>
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason)),
      ),
  )
  const { registerControlSurfaceIpcHandlers } =
    await import('../../../src/app/main/ipc/registerControlSurfaceIpcHandlers')
  registerControlSurfaceIpcHandlers({
    endpointResolver: async () => ({ hostname: '127.0.0.1', port: 1, token: 'test' }),
  })

  const answer = invokeHandledIpc(handlers.get(IPC_CHANNELS.controlSurfaceInvoke), null, {
    kind,
    id: 'filesystem.readFileBytesInMount',
    payload: { mountId: 'mount-1', uri: 'file:///example/picture.png' },
  })
  const settled = vi.fn()
  answer.then(settled, settled)
  await vi.advanceTimersByTimeAsync(14_900)
  expect(settled).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(200)

  await expect(answer).rejects.toMatchObject(expected)
})
