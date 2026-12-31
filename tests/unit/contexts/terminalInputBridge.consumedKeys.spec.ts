// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { handleTerminalCustomKeyEvent } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/inputBridge'

describe('terminal shortcuts own the DOM editing action', () => {
  it.each([
    { key: 'ArrowLeft', metaKey: true, data: '\x01' },
    { key: 'ArrowRight', metaKey: true, data: '\x05' },
    { key: 'Backspace', metaKey: true, data: '\x15' },
    { key: 'ArrowLeft', altKey: true, data: '\x1bb' },
    { key: 'ArrowRight', altKey: true, data: '\x1bf' },
    { key: 'Backspace', altKey: true, data: '\x17' },
    { key: 'Enter', shiftKey: true, data: '\x1b\r' },
  ])(
    'cancels native editing for $key ($data) and sends the existing bytes once',
    ({ data, ...key }) => {
      const event = new KeyboardEvent('keydown', { ...key, cancelable: true })
      const enqueue = vi.fn(() => expect(event.defaultPrevented).toBe(true))
      const flush = vi.fn()
      const options = {
        event,
        platformInfo: { platform: 'MacIntel' },
        ptyWriteQueue: { enqueue, flush },
        terminal: { hasSelection: () => false, getSelection: () => '' },
      }

      expect(handleTerminalCustomKeyEvent(options)).toBe(false)
      expect(event.defaultPrevented).toBe(true)
      expect(enqueue).toHaveBeenCalledExactlyOnceWith(data)
      expect(flush).toHaveBeenCalledTimes(1)

      handleTerminalCustomKeyEvent({
        ...options,
        event: new KeyboardEvent('keyup', { ...key, cancelable: true }),
      })
      expect(enqueue).toHaveBeenCalledTimes(1)
    },
  )

  it('leaves plain arrows to xterm', () => {
    const event = new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true })
    const enqueue = vi.fn()
    expect(
      handleTerminalCustomKeyEvent({
        event,
        platformInfo: { platform: 'MacIntel' },
        ptyWriteQueue: { enqueue, flush: vi.fn() },
        terminal: { hasSelection: () => false, getSelection: () => '' },
      }),
    ).toBe(true)
    expect(event.defaultPrevented).toBe(false)
    expect(enqueue).not.toHaveBeenCalled()
  })
})
