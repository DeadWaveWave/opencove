import { beforeEach, describe, expect, it, vi } from 'vitest'

const { handlers, clipboard, removeHandler } = vi.hoisted(() => ({
  handlers: new Map<string, () => unknown>(),
  clipboard: { readText: vi.fn(), read: vi.fn(), writeText: vi.fn() },
  removeHandler: vi.fn(),
}))

vi.mock('electron', () => ({ clipboard, ipcMain: { removeHandler } }))
vi.mock('../../../src/shared/mainIpc/registerHandledIpc', () => ({
  registerHandledIpc: (channel: string, handler: () => unknown) => handlers.set(channel, handler),
}))

import { registerClipboardIpcHandlers } from '../../../src/contexts/clipboard/presentation/main-ipc/register'

describe('terminal clipboard snapshot', () => {
  beforeEach(() => {
    handlers.clear()
    vi.clearAllMocks()
  })

  // Electron 44+: the clipboard module is asynchronous and lists entries by MIME type.
  it.each([true, false])('reports native image presence %s alongside text', async hasImage => {
    clipboard.readText.mockResolvedValue('clipboard text')
    clipboard.read.mockResolvedValue([
      { types: ['text/plain'] },
      { types: hasImage ? ['image/png'] : ['text/html'] },
    ])
    const registration = registerClipboardIpcHandlers()
    const handler = handlers.get('clipboard:read-terminal-paste')
    expect(handler).toBeDefined()
    expect(await handler?.()).toEqual({ text: 'clipboard text', hasImage })
    registration.dispose()
    expect(removeHandler).toHaveBeenCalledWith('clipboard:read-terminal-paste')
  })

  it('awaits the asynchronous clipboard write before the handler resolves', async () => {
    let settled = false
    clipboard.writeText.mockImplementation(async () => {
      await Promise.resolve()
      settled = true
    })
    const registration = registerClipboardIpcHandlers()
    const handler = handlers.get('clipboard:write-text') as (e: unknown, p: unknown) => unknown
    await handler(null, { text: 'copied' })
    expect(settled).toBe(true)
    expect(clipboard.writeText).toHaveBeenCalledWith('copied')
    registration.dispose()
  })

  it('resolves the write handler only after a write that settles in a later macrotask', async () => {
    let settled = false
    clipboard.writeText.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          setTimeout(() => {
            settled = true
            resolve()
          }, 20)
        }),
    )
    const registration = registerClipboardIpcHandlers()
    const handler = handlers.get('clipboard:write-text') as (e: unknown, p: unknown) => unknown
    await handler(null, { text: 'copied' })
    expect(settled).toBe(true)
    registration.dispose()
  })

  it('reports a rejected clipboard write to the caller', async () => {
    clipboard.writeText.mockRejectedValue(new Error('clipboard denied'))
    const registration = registerClipboardIpcHandlers()
    const handler = handlers.get('clipboard:write-text') as (e: unknown, p: unknown) => unknown
    await expect(handler(null, { text: 'copied' })).rejects.toThrow('clipboard denied')
    registration.dispose()
  })
})
