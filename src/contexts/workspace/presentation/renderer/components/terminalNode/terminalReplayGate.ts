import type { IDisposable, Terminal } from '@xterm/xterm'
import { suspendTerminalCwdObservation } from './links/terminalCwdObservation'
import { logTerminalReplayDiagnostics } from './terminalReplayDiagnosticsApi'

/**
 * Replayed history (presentation snapshots, raw PTY tails, placeholder scrollback) is written into
 * an xterm so the user can see it, but the program that produced it got its answers from the
 * terminal that first showed it, and it may have exited since. Anything xterm emits on its input
 * channel while it parses replayed bytes — query replies (DECRQM `$y`, DA, DSR, DECRQSS, colour
 * reports) and reports triggered by restored modes (focus `ESC[O` after `?1004h`) — must never
 * reach the PTY, or it is typed into whatever runs now.
 *
 * The replay window is delimited in-band: each replay is written as one chunk wrapped in private
 * OSC boundary markers, which xterm reports synchronously and in stream order through its public
 * parser API. xterm parses a chunk synchronously, so no keystroke can fall inside the window, and
 * live output queued before or after it stays outside. The token is random per terminal and is
 * only ever written into xterm, never into PTY output, so a program cannot forge a boundary.
 */
const TERMINAL_REPLAY_BOUNDARY_OSC = 7737

interface ReplayWindow {
  readonly id: number
  readonly suppressedReplyShapes: string[]
}

interface TerminalReplayGate {
  readonly token: string
  nextWindowId: number
  readonly pendingWindows: Map<number, ReplayWindow>
  activeWindow: ReplayWindow | null
}

/** `null` marks objects without xterm's parser API (test doubles); they replay without a gate. */
const gateByTerminal = new WeakMap<Terminal, TerminalReplayGate | null>()

function createBoundaryToken(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

// Applied after the ESC [ / ESC ] introducer.
const CSI_REPLY_SHAPE = /^([<=>?]?)[\d;:]*([ -/]*)([@-~])/u
const OSC_REPLY_SHAPE = /^(\d+)/u

/** Sequence shape without parameters, e.g. `CSI ?$y`, so logs never carry terminal content. */
function describeReplyShape(data: string): string {
  const csi = data.startsWith('\u001b[') ? CSI_REPLY_SHAPE.exec(data.slice(2)) : null
  if (csi) {
    return `CSI ${csi[1]}${csi[2]}${csi[3]}`
  }
  const osc = data.startsWith('\u001b]') ? OSC_REPLY_SHAPE.exec(data.slice(2)) : null
  if (osc) {
    return `OSC ${osc[1]}`
  }
  if (data.startsWith('\u001bP')) {
    return 'DCS'
  }
  return data.startsWith('\u001b') ? 'ESC' : 'text'
}

function resolveGate(terminal: Terminal): TerminalReplayGate | null {
  const known = gateByTerminal.get(terminal)
  if (known !== undefined) {
    return known
  }

  const parser = (terminal as Partial<Terminal>).parser
  if (
    !parser ||
    typeof parser.registerOscHandler !== 'function' ||
    typeof terminal.onData !== 'function' ||
    typeof terminal.onBinary !== 'function'
  ) {
    gateByTerminal.set(terminal, null)
    return null
  }

  const gate: TerminalReplayGate = {
    token: createBoundaryToken(),
    nextWindowId: 0,
    pendingWindows: new Map(),
    activeWindow: null,
  }
  // These registrations live as long as the terminal; xterm disposes them with it.
  parser.registerOscHandler(TERMINAL_REPLAY_BOUNDARY_OSC, data => {
    const [token, phase, windowId] = data.split(';')
    if (token !== gate.token) {
      return false
    }
    const id = Number(windowId)
    if (phase === 'begin') {
      gate.activeWindow = gate.pendingWindows.get(id) ?? null
    } else if (phase === 'end' && gate.activeWindow?.id === id) {
      gate.activeWindow = null
    }
    return true
  })
  const recordSuppressedReply = (data: string): void => {
    gate.activeWindow?.suppressedReplyShapes.push(describeReplyShape(data))
  }
  terminal.onData(recordSuppressedReply)
  terminal.onBinary(recordSuppressedReply)
  gateByTerminal.set(terminal, gate)
  return gate
}

/** True only while xterm is parsing replayed bytes, i.e. inside a replay window. */
export function isTerminalReplayParsing(terminal: Terminal): boolean {
  return (gateByTerminal.get(terminal)?.activeWindow ?? null) !== null
}

/**
 * The only way to read xterm's input channel (keystrokes, paste, query replies). Events emitted
 * while replayed bytes are parsed are dropped here, for every consumer.
 */
export function onTerminalLiveInput(
  terminal: Terminal,
  listeners: { onData: (data: string) => void; onBinary: (data: string) => void },
): IDisposable {
  resolveGate(terminal)
  const dataDisposable = terminal.onData(data => {
    if (!isTerminalReplayParsing(terminal)) {
      listeners.onData(data)
    }
  })
  const binaryDisposable = terminal.onBinary(data => {
    if (!isTerminalReplayParsing(terminal)) {
      listeners.onBinary(data)
    }
  })
  return {
    dispose: () => {
      dataDisposable.dispose()
      binaryDisposable.dispose()
    },
  }
}

function reportSuppressedReplies(sessionId: string | null, shapes: readonly string[]): void {
  if (shapes.length === 0) {
    return
  }

  const counts = new Map<string, number>()
  shapes.forEach(shape => counts.set(shape, (counts.get(shape) ?? 0) + 1))
  logTerminalReplayDiagnostics(
    'terminal-replay:replies-suppressed',
    'Terminal replies to replayed output were dropped instead of being sent to the PTY.',
    {
      sessionId,
      suppressedReplyCount: shapes.length,
      replyKinds: [...counts].map(([shape, count]) => `${shape} x${count}`).join(', '),
    },
  )
}

function writeChunk(terminal: Terminal, data: string, onParsed?: () => void): Promise<void> {
  return new Promise<void>(resolve => {
    terminal.write(data, () => {
      onParsed?.()
      resolve()
    })
  })
}

/** Writes replayed history into xterm without answering anything it contains. */
export async function writeTerminalReplayAsync(
  terminal: Terminal,
  data: string,
  options: { sessionId?: string } = {},
): Promise<void> {
  if (data.length === 0) {
    return
  }

  const suspendedCwdObservation = suspendTerminalCwdObservation(terminal)
  try {
    const gate = resolveGate(terminal)
    if (!gate) {
      await writeChunk(terminal, data)
      return
    }

    const replayWindow: ReplayWindow = { id: gate.nextWindowId++, suppressedReplyShapes: [] }
    const boundary = (phase: 'begin' | 'end') =>
      `\u001b]${TERMINAL_REPLAY_BOUNDARY_OSC};${gate.token};${phase};${replayWindow.id}\u0007`
    gate.pendingWindows.set(replayWindow.id, replayWindow)
    await writeChunk(terminal, `${boundary('begin')}${data}${boundary('end')}`, () => {
      // ESC aborts any unfinished sequence, so the end marker always parses; this only guards it.
      if (gate.activeWindow === replayWindow) {
        gate.activeWindow = null
      }
      gate.pendingWindows.delete(replayWindow.id)
    })
    reportSuppressedReplies(options.sessionId ?? null, replayWindow.suppressedReplyShapes)
  } finally {
    suspendedCwdObservation.dispose()
  }
}

/** @internal */
export const terminalReplayBoundaryOscForTests = TERMINAL_REPLAY_BOUNDARY_OSC
