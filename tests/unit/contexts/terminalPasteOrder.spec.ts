// @vitest-environment happy-dom
import type { Terminal } from '@xterm/xterm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTerminalCommandInputState } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/commandInput'
import { createRuntimeTerminalInputBridge } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/createRuntimeTerminalInputBridge'
import { createTerminalInputOrder } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalInputOrder'

type ClipboardAnswer = { text: string; hasImage: boolean }

/** A terminal whose clipboard reads are answered by the test, as a slow main process would. */
function createTerminalFixture(platform = 'linux') {
  const reads: Array<{ answer: (value: ClipboardAnswer) => void; fail: () => void }> = []
  const written: string[] = []
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    writable: true,
    value: {
      meta: { platform },
      pty: {
        write: async ({ data }: { data: string }) => {
          written.push(data)
        },
      },
      clipboard: {
        readTerminalPaste: () =>
          new Promise<ClipboardAnswer>((answer, reject) => {
            reads.push({ answer, fail: () => reject(new Error('denied')) })
          }),
      },
    },
  })
  let type = (_data: string): void => undefined
  let mouse = (_data: string): void => undefined
  let onKey = (_event: KeyboardEvent): boolean => true
  const terminal = {
    attachCustomKeyEventHandler: (handler: typeof onKey) => {
      onKey = handler
    },
    getSelection: () => '',
    hasSelection: () => false,
    onBinary: (listener: typeof mouse) => {
      mouse = listener
      return { dispose: vi.fn() }
    },
    onData: (listener: typeof type) => {
      type = listener
      return { dispose: vi.fn() }
    },
  } as unknown as Terminal
  const onCommandRun = vi.fn()
  const bridge = createRuntimeTerminalInputBridge({
    terminal,
    sessionId: 'session',
    openTerminalFind: vi.fn(),
    onCommandRunRef: { current: onCommandRun },
    onAgentOverlayExitRef: { current: undefined },
    commandInputStateRef: { current: createTerminalCommandInputState() },
    suppressPtyResizeRef: { current: false },
    syncTerminalSize: vi.fn(),
    shouldGateInitialUserInput: false,
    pendingUserInputBufferRef: { current: [] },
    recentUserInteractionAtRef: { current: Date.now() },
    inputDiagnosticsEnabled: false,
    terminalDiagnostics: { log: vi.fn() },
  })
  bridge.enableTerminalDataForwarding()
  return {
    bridge,
    onCommandRun,
    type: (data: string) => type(data),
    mouse: (data: string) => mouse(data),
    press: (init: KeyboardEventInit) => onKey(new KeyboardEvent('keydown', init)),
    paste: async () => {
      onKey(new KeyboardEvent('keydown', { key: 'V', ctrlKey: true, shiftKey: true }))
      await vi.advanceTimersByTimeAsync(0)
      return reads.at(-1)!
    },
    /** What the PTY has received so far, in order. */
    received: async () => {
      await vi.advanceTimersByTimeAsync(0)
      return written.join('')
    },
  }
}

const text = (value: string): ClipboardAnswer => ({ text: value, hasImage: false })

describe('terminal input order', () => {
  it('goes on after a delivery that failed', () => {
    const order = createTerminalInputOrder()
    const delivered: string[] = []
    const fill = order.reserve()
    order.push(() => delivered.push('typed while reading'))
    expect(() =>
      fill(() => {
        throw new Error('delivery failed')
      }),
    ).toThrow('delivery failed')
    order.push(() => delivered.push('typed later'))
    expect(delivered).toEqual(['typed while reading', 'typed later'])
  })
})

describe('terminal input that follows a paste', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('reaches the PTY after the pasted text, however long the clipboard read takes', async () => {
    const terminal = createTerminalFixture()
    terminal.type('echo ')
    const read = await terminal.paste()
    terminal.type('"')
    terminal.type('\r')
    expect(await terminal.received()).toBe('echo ')

    read.answer(text('token'))
    expect(await terminal.received()).toBe('echo token"\r')
    expect(terminal.onCommandRun).toHaveBeenCalledExactlyOnceWith('echo token"', expect.any(Number))
  })

  it('keeps its place among several pastes, special keys and mouse reports', async () => {
    const terminal = createTerminalFixture()
    const first = await terminal.paste()
    terminal.type('a')
    const second = await terminal.paste()
    terminal.press({ key: 'Enter', shiftKey: true })
    terminal.mouse('m')

    second.answer(text('2'))
    expect(await terminal.received()).toBe('')
    first.answer(text('1'))
    expect(await terminal.received()).toBe('1a2\u001b\rm')
  })

  it.each([
    ['is empty', (read: { answer: (value: ClipboardAnswer) => void }) => read.answer(text(''))],
    ['is refused', (read: { fail: () => void }) => read.fail()],
  ])('continues when the clipboard %s', async (_name, settle) => {
    const terminal = createTerminalFixture()
    const read = await terminal.paste()
    terminal.type('ls\r')
    settle(read)
    expect(await terminal.received()).toBe('ls\r')
  })

  it('does not delay the replies a program is waiting for', async () => {
    const terminal = createTerminalFixture()
    await terminal.paste()
    terminal.type('\u001b[1;1R')
    expect(await terminal.received()).toBe('\u001b[1;1R')
  })

  it('continues while a browser still asks for permission to read the clipboard', async () => {
    const terminal = createTerminalFixture()
    const read = await terminal.paste()
    terminal.type('ls\r')
    expect(await terminal.received()).toBe('')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await terminal.received()).toBe('ls\r')

    terminal.type('x')
    read.answer(text('late'))
    expect(await terminal.received()).toBe('ls\rxlate')
  })

  // ChromeOS and Android report no platform the web client knows, while `navigator.platform` is
  // Linux: the shortcut is the same, so the paste must keep its place there too.
  it('waits for the paste in a browser on a platform without a name of its own', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux x86_64')
    const terminal = createTerminalFixture('browser')
    const read = await terminal.paste()
    terminal.type('\r')
    expect(await terminal.received()).toBe('')

    read?.answer(text('ls'))
    expect(await terminal.received()).toBe('ls\r')
  })

  it('is dropped together with a paste that never arrived', async () => {
    const terminal = createTerminalFixture()
    const read = await terminal.paste()
    terminal.type('ls\r')
    terminal.bridge.dispose()
    read.answer(text('late'))
    expect(await terminal.received()).toBe('')
    expect(vi.getTimerCount()).toBe(0)
  })
})
