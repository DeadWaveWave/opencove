// @vitest-environment happy-dom
import { Terminal } from '@xterm/xterm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  onTerminalLiveInput,
  terminalReplayBoundaryOscForTests,
  writeTerminalReplayAsync,
} from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalReplayGate'
import { hydrateTerminalFromSnapshot } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/hydrateFromSnapshot'
import { registerOpenCodeOscColorQueryResponder } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/opencodeOscColorQueryResponder'

// What a TUI (here: pi) prints at startup to probe the terminal: DECRQM for six modes, kitty
// keyboard, XTVERSION, focus reporting on, colour queries, DA1/DA2, cursor position, DECRQSS.
const STARTUP_PROBES = [
  '\u001b[?1016$p\u001b[?2027$p\u001b[?2031$p\u001b[?1004$p\u001b[?2004$p\u001b[?2026$p',
  '\u001b[>0q\u001b[?u\u001b[?1004h',
  '\u001b]10;?\u0007\u001b]11;?\u0007\u001b]4;1;?\u0007',
  '\u001b[c\u001b[>c\u001b[6n\u001b[5n\u001b[2$p',
  '\u001bP$qm\u001b\\',
].join('')

const terminals: Terminal[] = []
function createTerminal(): Terminal {
  const terminal = new Terminal({ allowProposedApi: true, cols: 80, rows: 8, scrollback: 50 })
  terminals.push(terminal)
  return terminal
}

const writeLive = (terminal: Terminal, data: string) =>
  new Promise<void>(resolve => terminal.write(data, resolve))

function recordLiveInput(terminal: Terminal): string[] {
  const received: string[] = []
  onTerminalLiveInput(terminal, {
    onData: data => received.push(data),
    onBinary: data => received.push(data),
  })
  return received
}

function screenText(terminal: Terminal): string {
  const buffer = terminal.buffer.active
  const lines: string[] = []
  for (let row = 0; row < buffer.length; row += 1) {
    lines.push(buffer.getLine(row)?.translateToString(true) ?? '')
  }
  return lines.join('\n').trimEnd()
}

const logRuntimeDiagnostics = vi.fn()
beforeEach(() => {
  logRuntimeDiagnostics.mockClear()
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    writable: true,
    value: { debug: { logRuntimeDiagnostics } },
  })
})
afterEach(() => {
  terminals.splice(0).forEach(terminal => terminal.dispose())
})

describe('terminal replay gate', () => {
  it('sends nothing to the PTY while replayed startup probes are parsed', async () => {
    const terminal = createTerminal()
    const received = recordLiveInput(terminal)

    await writeTerminalReplayAsync(terminal, `pi v1\r\n${STARTUP_PROBES}~/phi % `, {
      sessionId: 'session-replay',
    })

    expect(received).toEqual([])
    expect(screenText(terminal)).toBe('pi v1\n~/phi %')
  })

  it('still answers a live probe written after a replay', async () => {
    const terminal = createTerminal()
    const received = recordLiveInput(terminal)

    await writeTerminalReplayAsync(terminal, STARTUP_PROBES)
    await writeLive(terminal, '\u001b[?2026$p')

    expect(received).toEqual(['\u001b[?2026;2$y'])
  })

  it('confines the window to the replay chunk when live output is queued right behind it', async () => {
    const terminal = createTerminal()
    const received = recordLiveInput(terminal)

    // Both writes are queued before xterm parses either, so they are parsed back to back.
    const replay = writeTerminalReplayAsync(terminal, '\u001b[?2004$p')
    const live = writeLive(terminal, '\u001b[?2026$p')
    await Promise.all([replay, live])

    expect(received).toEqual(['\u001b[?2026;2$y'])
  })

  it('delivers user input typed while a replay is queued', async () => {
    const terminal = createTerminal()
    const received = recordLiveInput(terminal)

    const replay = writeTerminalReplayAsync(terminal, STARTUP_PROBES)
    terminal.input('ls\r')
    await replay
    terminal.input('q')

    expect(received).toEqual(['ls\r', 'q'])
  })

  it.each([
    ['an unterminated OSC', '\u001b]0;half a title'],
    ['an unterminated CSI', '\u001b[12;'],
    ['an unterminated DCS', '\u001bP$q'],
    ['a lone ESC', '\u001b'],
  ])('closes the window when the replay ends in %s', async (_label, tail) => {
    const terminal = createTerminal()
    const received = recordLiveInput(terminal)

    await writeTerminalReplayAsync(terminal, `\u001b[?1004$p${tail}`)
    await writeLive(terminal, '\u001b[?2026$p')

    expect(received).toEqual(['\u001b[?2026;2$y'])
  })

  it('ignores boundary markers printed by a program, which cannot know the token', async () => {
    const terminal = createTerminal()
    const received = recordLiveInput(terminal)
    await writeTerminalReplayAsync(terminal, 'history')

    const forgedBegin = `\u001b]${terminalReplayBoundaryOscForTests};guess;begin;0\u0007`
    await writeLive(terminal, `${forgedBegin}\u001b[?2026$p`)

    expect(received).toEqual(['\u001b[?2026;2$y'])
  })

  it('logs the dropped replies once per replay, by shape only', async () => {
    const terminal = createTerminal()
    recordLiveInput(terminal)

    await writeTerminalReplayAsync(terminal, `${STARTUP_PROBES}${STARTUP_PROBES}`, {
      sessionId: 'session-log',
    })
    await writeTerminalReplayAsync(terminal, 'plain history with no probes')

    expect(logRuntimeDiagnostics).toHaveBeenCalledTimes(1)
    const [entry] = logRuntimeDiagnostics.mock.calls[0] as [
      { event: string; details: Record<string, unknown> },
    ]
    expect(entry.event).toBe('terminal-replay:replies-suppressed')
    expect(entry.details.sessionId).toBe('session-log')
    expect(entry.details.replyKinds).toContain('CSI ?$y x12')
    expect(entry.details.replyKinds).toContain('CSI O x2')
    expect(String(entry.details.replyKinds)).not.toMatch(/\d;/)
  })

  it('keeps the OpenCode colour responder quiet for replayed colour queries', async () => {
    const terminal = createTerminal()
    recordLiveInput(terminal)
    const enqueue = vi.fn()
    registerOpenCodeOscColorQueryResponder({
      terminal,
      ptyWriteQueue: { enqueue, flush: vi.fn() },
    })

    await writeTerminalReplayAsync(terminal, '\u001b]4;1;?\u0007\u001b]13;?\u0007')
    expect(enqueue).not.toHaveBeenCalled()

    await writeLive(terminal, '\u001b]4;1;?\u0007')
    expect(enqueue).toHaveBeenCalledWith('\u001b]4;1;#cd0000\u0007')
  })

  it('does not answer probes in a hydrated raw PTY tail', async () => {
    const terminal = createTerminal()
    const received = recordLiveInput(terminal)
    const rawTail = `pi v1\r\n${STARTUP_PROBES}\r\n~/phi % `

    const result = await hydrateTerminalFromSnapshot({
      attachPromise: Promise.resolve(undefined),
      sessionId: 'session-hydrate',
      terminal,
      kind: 'terminal',
      cachedScreenState: null,
      persistedSnapshot: rawTail,
      takePtySnapshot: async () => ({ data: `${rawTail}${STARTUP_PROBES}` }),
      isDisposed: () => false,
      onHydratedWriteCommitted: () => undefined,
      finalizeHydration: () => undefined,
    })

    expect(result).toBe('complete')
    expect(received).toEqual([])
  })
})
