import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../../src/shared/contracts/ipc'
import { broadcastWindowFocus } from '../../../src/app/main/ipc/windowFocus'

function fakeWindow() {
  const window = new EventEmitter() as EventEmitter & {
    destroyed: boolean
    isDestroyed: () => boolean
    isFocused: ReturnType<typeof vi.fn>
    webContents: { send: ReturnType<typeof vi.fn>; isDestroyed: () => boolean }
  }
  window.destroyed = false
  window.isDestroyed = () => window.destroyed
  window.isFocused = vi.fn(() => false)
  window.webContents = { send: vi.fn(), isDestroyed: () => window.destroyed }
  return window
}

describe('broadcastWindowFocus', () => {
  it('tells the renderer when its window gains and loses focus', () => {
    const window = fakeWindow()
    broadcastWindowFocus(window as unknown as BrowserWindow)

    window.emit('blur')
    window.emit('focus')

    expect(window.webContents.send.mock.calls).toEqual([
      [IPC_CHANNELS.windowChromeFocusChanged, { isFocused: false }],
      [IPC_CHANNELS.windowChromeFocusChanged, { isFocused: true }],
    ])
  })

  it('tells the renderer when its window is minimised or hidden, which are not in front either', () => {
    const window = fakeWindow()
    broadcastWindowFocus(window as unknown as BrowserWindow)

    window.emit('minimize')
    window.emit('hide')

    expect(window.webContents.send.mock.calls).toEqual([
      [IPC_CHANNELS.windowChromeFocusChanged, { isFocused: false }],
      [IPC_CHANNELS.windowChromeFocusChanged, { isFocused: false }],
    ])
  })

  it('asks the window, not an assumption, when it is restored or shown again', () => {
    const window = fakeWindow()
    broadcastWindowFocus(window as unknown as BrowserWindow)

    window.isFocused.mockReturnValue(false)
    window.emit('restore')
    window.emit('show')
    window.isFocused.mockReturnValue(true)
    window.emit('show')
    window.emit('restore')

    expect(window.webContents.send.mock.calls).toEqual([
      [IPC_CHANNELS.windowChromeFocusChanged, { isFocused: false }],
      [IPC_CHANNELS.windowChromeFocusChanged, { isFocused: false }],
      [IPC_CHANNELS.windowChromeFocusChanged, { isFocused: true }],
      [IPC_CHANNELS.windowChromeFocusChanged, { isFocused: true }],
    ])
  })

  it('sends nothing to a destroyed window', () => {
    const window = fakeWindow()
    broadcastWindowFocus(window as unknown as BrowserWindow)

    window.destroyed = true
    window.emit('blur')

    expect(window.webContents.send).not.toHaveBeenCalled()
  })
})
