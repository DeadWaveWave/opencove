import { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  PresentationSnapshotTerminalResult,
  TerminalWindowsPty,
} from '../../../src/shared/contracts/dto'
import { normalizeWindowsPty } from '../../../src/shared/terminal/windowsPtyMeta'
import { syncTerminalWindowsPty } from '../../../src/shared/terminal/xtermParser'
import { prepareRuntimePresentationAttach } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/useTerminalRuntimeSession.support'
import {
  resizeTerminalWithWindowsConptyScrollbackReflow,
  shouldForceWindowsConptyResizeReflow,
} from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalWindowsPtyReflow'

const OLD_CONPTY: TerminalWindowsPty = { backend: 'conpty', buildNumber: 19045 }
const NEW_CONPTY: TerminalWindowsPty = { backend: 'conpty', buildNumber: 26200 }
const LONG_LINE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

const terminals: Terminal[] = []
afterEach(() => {
  terminals.splice(0).forEach(terminal => terminal.dispose())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function createTerminal(windowsPty?: TerminalWindowsPty | null): Terminal {
  const terminal = new Terminal({
    cols: 10,
    rows: 3,
    scrollback: 100,
    ...(windowsPty ? { windowsPty } : {}),
  })
  terminals.push(terminal)
  return terminal
}

function snapshot(windowsPty?: TerminalWindowsPty | null): PresentationSnapshotTerminalResult {
  return {
    sessionId: 'session-1',
    epoch: 1,
    appliedSeq: 7,
    presentationRevision: 1,
    cols: 80,
    rows: 24,
    bufferKind: 'normal',
    cursor: { x: 0, y: 0 },
    title: null,
    serializedScreen: 'ready',
    ...(windowsPty !== undefined ? { windowsPty } : {}),
  }
}

describe('normalizeWindowsPty keeps the three answers apart', () => {
  it.each([
    ['a ConPTY object', OLD_CONPTY, OLD_CONPTY],
    ['explicit null', null, null],
    ['absent', undefined, undefined],
    ['a string', 'conpty', undefined],
    ['an array', [], undefined],
    ['another backend', { backend: 'winpty', buildNumber: 1 }, undefined],
    ['a zero build', { backend: 'conpty', buildNumber: 0 }, undefined],
    ['a fractional build', { backend: 'conpty', buildNumber: 1.5 }, undefined],
    ['a string build', { backend: 'conpty', buildNumber: '19045' }, undefined],
    ['no build', { backend: 'conpty' }, undefined],
  ])('%s', (_name, input, expected) => {
    expect(normalizeWindowsPty(input)).toEqual(expected)
    expect(normalizeWindowsPty(input) === null).toBe(expected === null)
  })

  it('drops keys it does not know', () => {
    expect(normalizeWindowsPty({ ...OLD_CONPTY, extra: 1 })).toStrictEqual(OLD_CONPTY)
  })
})

describe('syncTerminalWindowsPty applies the PTY host answer to a terminal', () => {
  it('sets the host ConPTY on a terminal built without one', () => {
    const terminal = createTerminal(null)

    syncTerminalWindowsPty(terminal, OLD_CONPTY)

    expect(terminal.options.windowsPty).toEqual(OLD_CONPTY)
  })

  it('clears ConPTY when the host reports none', () => {
    const terminal = createTerminal(OLD_CONPTY)

    syncTerminalWindowsPty(terminal, null)

    expect(terminal.options.windowsPty?.backend).toBeUndefined()
  })

  it.each([
    ['a client with ConPTY', OLD_CONPTY],
    ['a client without ConPTY', null],
  ])('an unknown host leaves %s as it was', (_name, own) => {
    const terminal = createTerminal(own)
    const before = terminal.options.windowsPty

    syncTerminalWindowsPty(terminal, undefined)

    expect(terminal.options.windowsPty).toEqual(before)
  })

  it.each([
    ['an old build to a new build', OLD_CONPTY, NEW_CONPTY],
    ['a new build to an old build', NEW_CONPTY, OLD_CONPTY],
  ])('replaces the client ConPTY build: %s', (_name, own, host) => {
    const terminal = createTerminal(own)

    syncTerminalWindowsPty(terminal, host)

    expect(terminal.options.windowsPty).toEqual(host)
    expect(shouldForceWindowsConptyResizeReflow(terminal.options.windowsPty)).toBe(
      host === OLD_CONPTY,
    )
  })

  it('does not write the option when the host equals the client', () => {
    const writes: unknown[] = []
    const fake = {
      options: Object.defineProperty({}, 'windowsPty', {
        get: () => OLD_CONPTY,
        set: (value: unknown) => writes.push(value),
      }),
    } as unknown as Terminal

    syncTerminalWindowsPty(fake, { ...OLD_CONPTY })

    expect(writes).toEqual([])
  })

  it('does not write the option when neither side has ConPTY', () => {
    const writes: unknown[] = []
    const fake = {
      options: Object.defineProperty({}, 'windowsPty', {
        get: () => ({}),
        set: (value: unknown) => writes.push(value),
      }),
    } as unknown as Terminal

    syncTerminalWindowsPty(fake, null)

    expect(writes).toEqual([])
  })
})

describe('the resize shim follows the host answer', () => {
  async function overflowThenWiden(terminal: Terminal): Promise<string[]> {
    await new Promise<void>(resolve =>
      terminal.write(`${LONG_LINE}\r\n${LONG_LINE}\r\n${LONG_LINE}\r\n`, resolve),
    )
    resizeTerminalWithWindowsConptyScrollbackReflow(terminal, 20, 3)
    return Array.from(
      { length: terminal.buffer.active.length },
      (_, index) => terminal.buffer.active.getLine(index)?.translateToString(true) ?? '',
    )
  }

  it('reflows scrollback after a sync to an old ConPTY host', async () => {
    const terminal = createTerminal(null)
    syncTerminalWindowsPty(terminal, OLD_CONPTY)

    expect(await overflowThenWiden(terminal)).toContain('abcdefghijklmnopqrst')
    expect(terminal.options.windowsPty).toEqual(OLD_CONPTY)
  })

  it('does not apply the shim after a sync to a host without ConPTY', () => {
    const terminal = createTerminal(OLD_CONPTY)
    expect(shouldForceWindowsConptyResizeReflow(terminal.options.windowsPty)).toBe(true)

    syncTerminalWindowsPty(terminal, null)

    expect(shouldForceWindowsConptyResizeReflow(terminal.options.windowsPty)).toBe(false)
  })
})

describe('the host answer reaches the terminal before attach', () => {
  function stubApi(options: {
    presentationSnapshot: () => Promise<PresentationSnapshotTerminalResult>
  }): void {
    vi.stubGlobal('window', { opencoveApi: { pty: options } })
  }

  it('applies the first snapshot answer before attach is called', async () => {
    const terminal = createTerminal(null)
    let optionAtAttach: unknown = 'not attached'
    const attach = vi.fn(async () => {
      optionAtAttach = terminal.options.windowsPty
      return undefined
    })
    stubApi({
      presentationSnapshot: () =>
        new Promise(resolve => setTimeout(() => resolve(snapshot(OLD_CONPTY)), 20)),
    })

    const { attachPromise } = prepareRuntimePresentationAttach({
      ptyApi: { attach } as never,
      sessionId: 'session-1',
      isLiveSessionReattach: true,
      commitInitialGeometry: async () => null,
      onHostWindowsPty: windowsPty => syncTerminalWindowsPty(terminal, windowsPty),
    })
    await attachPromise

    expect(optionAtAttach).toEqual(OLD_CONPTY)
    expect(attach).toHaveBeenCalledTimes(1)
  })

  it('an old Worker snapshot without the field leaves the client value in place', async () => {
    const terminal = createTerminal(OLD_CONPTY)
    stubApi({ presentationSnapshot: async () => snapshot() })

    const { attachPromise } = prepareRuntimePresentationAttach({
      ptyApi: { attach: vi.fn(async () => undefined) } as never,
      sessionId: 'session-1',
      isLiveSessionReattach: true,
      commitInitialGeometry: async () => null,
      onHostWindowsPty: windowsPty => syncTerminalWindowsPty(terminal, windowsPty),
    })
    await attachPromise

    expect(terminal.options.windowsPty).toEqual(OLD_CONPTY)
  })

  it('a host without ConPTY clears the client value before attach', async () => {
    const terminal = createTerminal(NEW_CONPTY)
    let optionAtAttach: unknown = 'not attached'
    stubApi({ presentationSnapshot: async () => snapshot(null) })

    const { attachPromise } = prepareRuntimePresentationAttach({
      ptyApi: {
        attach: vi.fn(async () => {
          optionAtAttach = terminal.options.windowsPty?.backend
          return undefined
        }),
      } as never,
      sessionId: 'session-1',
      isLiveSessionReattach: true,
      commitInitialGeometry: async () => null,
      onHostWindowsPty: windowsPty => syncTerminalWindowsPty(terminal, windowsPty),
    })
    await attachPromise

    expect(optionAtAttach).toBeUndefined()
  })

  it('applies the answer from a later snapshot on a live reattach whose first fetch failed', async () => {
    const terminal = createTerminal(null)
    const presentationSnapshot = vi
      .fn()
      .mockRejectedValueOnce(new Error('first fetch failed'))
      .mockResolvedValue(snapshot(OLD_CONPTY))
    stubApi({ presentationSnapshot })

    const { attachPromise, presentationSnapshotPromise } = prepareRuntimePresentationAttach({
      ptyApi: { attach: vi.fn(async () => undefined) } as never,
      sessionId: 'session-1',
      isLiveSessionReattach: true,
      commitInitialGeometry: async () => ({ cols: 80, rows: 24, changed: false }),
      onHostWindowsPty: windowsPty => syncTerminalWindowsPty(terminal, windowsPty),
    })
    await attachPromise
    await presentationSnapshotPromise

    expect(terminal.options.windowsPty).toEqual(OLD_CONPTY)
  })

  it('applies the answer from a later snapshot when the first fetch failed', async () => {
    const terminal = createTerminal(null)
    const presentationSnapshot = vi
      .fn()
      .mockRejectedValueOnce(new Error('first fetch failed'))
      .mockResolvedValue(snapshot(OLD_CONPTY))
    stubApi({ presentationSnapshot })

    const { attachPromise, presentationSnapshotPromise } = prepareRuntimePresentationAttach({
      ptyApi: { attach: vi.fn(async () => undefined) } as never,
      sessionId: 'session-1',
      isLiveSessionReattach: false,
      commitInitialGeometry: async () => null,
      onHostWindowsPty: windowsPty => syncTerminalWindowsPty(terminal, windowsPty),
    })
    await attachPromise
    await presentationSnapshotPromise

    expect(terminal.options.windowsPty).toEqual(OLD_CONPTY)
  })
})
