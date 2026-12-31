import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import { registerBrowserProfileIpcHandlers } from '../../../src/contexts/browser/presentation/main-ipc/register'
import { invokeHandledIpc } from './ipcTestUtils'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  },
  shell: {},
}))

const respondPermission = vi.fn()
const respond = (payload: unknown) =>
  invokeHandledIpc(handlers.get(IPC_CHANNELS.browserProfileRespondPermission), {}, payload)

beforeEach(() => {
  respondPermission.mockClear()
  registerBrowserProfileIpcHandlers(() => Promise.reject(new Error('not needed')), {
    cancelDownload: vi.fn(),
    respondPermission,
  })
})

describe('website permission response', () => {
  it('passes on only the answer', async () => {
    await respond({ promptId: ' p1 ', decision: 'allow', remember: false, nodeId: 'website-1' })
    expect(respondPermission).toHaveBeenCalledExactlyOnceWith({
      promptId: 'p1',
      decision: 'allow',
      remember: false,
    })
  })

  it.each([
    null,
    { decision: 'allow', remember: true },
    { promptId: ' ', decision: 'allow', remember: true },
    { promptId: 'p1', decision: 'maybe', remember: true },
    { promptId: 'p1', decision: 'allow' },
    { promptId: 'p1', decision: 'allow', remember: 'yes' },
  ])('rejects %j', async payload => {
    await expect(respond(payload)).rejects.toThrow()
    expect(respondPermission).not.toHaveBeenCalled()
  })
})
