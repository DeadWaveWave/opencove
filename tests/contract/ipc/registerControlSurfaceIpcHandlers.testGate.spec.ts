import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import { invokeHandledIpc } from './ipcTestUtils'

// #889: control-surface:invoke is a generic pass-through to a full-access endpoint. Outside the
// test gate it refuses the raw state write, which approves roots from data.

async function setup(nodeEnv: string) {
  vi.resetModules()
  vi.stubEnv('NODE_ENV', nodeEnv)
  delete process.env.OPENCOVE_TEST_USER_DATA_DIR
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  vi.doMock('electron', () => ({
    app: { getPath: vi.fn(() => '/tmp/opencove-user-data') },
    ipcMain: {
      handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      },
      removeHandler: (channel: string) => handlers.delete(channel),
    },
  }))
  const invokeControlSurface = vi.fn(async () => ({
    httpStatus: 200,
    result: { ok: true, value: { forwarded: true } },
  }))
  vi.doMock('../../../src/app/main/controlSurface/remote/controlSurfaceHttpClient', () => ({
    invokeControlSurface,
  }))
  const { registerControlSurfaceIpcHandlers } =
    await import('../../../src/app/main/ipc/registerControlSurfaceIpcHandlers')
  registerControlSurfaceIpcHandlers({
    endpointResolver: async () => ({ hostname: '127.0.0.1', port: 1, token: 't' }),
  })
  return { handler: handlers.get(IPC_CHANNELS.controlSurfaceInvoke), invokeControlSurface }
}

describe('control-surface:invoke raw state write (#889)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('V9: refuses sync.writeWorkspaceStateRaw outside the test gate and sends nothing', async () => {
    const { handler, invokeControlSurface } = await setup('production')

    await expect(
      invokeHandledIpc(handler, null, {
        kind: 'command',
        id: 'sync.writeWorkspaceStateRaw',
        payload: { raw: '{}' },
      }),
    ).rejects.toMatchObject({ code: 'common.forbidden' })
    expect(invokeControlSurface).not.toHaveBeenCalled()
  })

  it('still forwards the other operations outside the test gate', async () => {
    const { handler, invokeControlSurface } = await setup('production')

    await invokeHandledIpc(handler, null, { kind: 'query', id: 'sync.state', payload: null })

    expect(invokeControlSurface).toHaveBeenCalledTimes(1)
  })

  it('forwards sync.writeWorkspaceStateRaw under the test gate', async () => {
    const { handler, invokeControlSurface } = await setup('test')

    await invokeHandledIpc(handler, null, {
      kind: 'command',
      id: 'sync.writeWorkspaceStateRaw',
      payload: { raw: '{}' },
    })

    expect(invokeControlSurface).toHaveBeenCalledTimes(1)
  })
})
