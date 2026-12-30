import { describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, MenuItemConstructorOptions } from 'electron'

const electron = vi.hoisted(() => ({
  buildFromTemplate: vi.fn((_template: unknown) => ({ popup: vi.fn() })),
}))
vi.mock('electron', () => ({ Menu: { buildFromTemplate: electron.buildFromTemplate } }))
vi.mock('../../../src/platform/persistence/sqlite/PersistenceStore', () => ({
  createPersistenceStore: async () => ({
    readAppState: async () => ({
      settings: {
        quickPhrases: [{ id: 'phrase-1', title: 'Greeting', content: 'Hello', enabled: true }],
      },
    }),
  }),
}))

describe('registerQuickPhrasesContextMenu', () => {
  it('does not throw when disposed after the window is destroyed', async () => {
    vi.resetModules()
    const { registerQuickPhrasesContextMenu } =
      await import('../../../src/app/main/contextMenu/registerQuickPhrasesContextMenu')

    const removeListener = vi.fn(() => {
      throw new TypeError('Object has been destroyed')
    })

    const disposable = registerQuickPhrasesContextMenu({
      window: {
        isDestroyed: () => true,
        webContents: {
          isDestroyed: () => true,
          on: vi.fn(),
          removeListener,
        },
      } as unknown as BrowserWindow,
      userDataPath: '/mock/user-data',
      workerEndpointResolver: null,
    })

    expect(() => disposable.dispose()).not.toThrow()
    expect(removeListener).not.toHaveBeenCalled()
  })
  it('leaves no unhandled rejection when the page cannot take the phrase', async () => {
    const { registerQuickPhrasesContextMenu } =
      await import('../../../src/app/main/contextMenu/registerQuickPhrasesContextMenu')
    const on = vi.fn()
    const inserted: string[] = []
    // Not a `vi.fn`: a spy settles the promise it returns, which would hide the rejection.
    const insertText = async (text: string) => {
      inserted.push(text)
      throw new Error('the page is gone')
    }
    registerQuickPhrasesContextMenu({
      window: {
        isDestroyed: () => false,
        webContents: { isDestroyed: () => false, on, insertText },
      } as unknown as BrowserWindow,
      userDataPath: '/mock/user-data',
      workerEndpointResolver: null,
    })
    const openContextMenu = on.mock.calls[0]![1] as (event: unknown, params: unknown) => void
    openContextMenu({ preventDefault: vi.fn() }, { isEditable: true })
    await vi.waitFor(() => expect(electron.buildFromTemplate).toHaveBeenCalledOnce())

    const template = electron.buildFromTemplate.mock.calls[0]![0] as MenuItemConstructorOptions[]
    const phrases = template.at(-1)!.submenu as MenuItemConstructorOptions[]
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      ;(phrases[0]!.click as () => void)()
      // Node reports an unhandled rejection once the microtasks of the current task have run.
      await new Promise(resolve => setImmediate(resolve))
    } finally {
      process.off('unhandledRejection', unhandled)
    }

    expect(inserted).toEqual(['Hello'])
    expect(unhandled).not.toHaveBeenCalled()
  })
})
