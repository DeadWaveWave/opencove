import { readAgentScreenChrome, type AgentScreenChrome } from './agentScreenChrome'
import {
  isShellPrompt,
  summarizeTerminalScreen,
  type TerminalScreenText,
} from './terminalScreenText'

/** The part of an xterm the digest reads. It never writes to the terminal. */
export interface ReadableTerminal {
  readonly rows: number
  readonly buffer: {
    readonly active: {
      readonly type: 'normal' | 'alternate'
      readonly baseY: number
      readonly cursorY: number
      getLine(
        row: number,
      ): { isWrapped: boolean; translateToString(trimRight?: boolean): string } | undefined
    }
  }
  onWriteParsed?: (listener: () => void) => { dispose(): void }
}

export interface TerminalScreenDigest extends TerminalScreenText {
  /** A full-screen program: what matters is at the top, not in the newest row. */
  isFullScreen: boolean
  /** The shell waits for a command, so whatever ran on the screen is over. */
  isAtPrompt: boolean
  /** The model and the meters an agent's program shows; null for a plain terminal. */
  chrome: AgentScreenChrome | null
}

/** What a screen means depends on the program that draws it, and whom it is about on the session. */
export interface TerminalScreenReader {
  /** Empty before the session has started. */
  sessionId: string
  isAgent: boolean
}

/** Text on a card may lag behind the terminal by this much, whatever the terminal prints. */
export const TERMINAL_SCREEN_DIGEST_INTERVAL_MS = 750

const EMPTY: TerminalScreenDigest = {
  lines: [],
  dialog: null,
  isFullScreen: false,
  isAtPrompt: false,
  chrome: null,
}

interface ScreenEntry extends TerminalScreenReader {
  terminal: ReadableTerminal | null
  /** The terminal the digest was read from, as long as it is there. */
  source: ReadableTerminal | null
  /** Printed something since the last reading. */
  isStale: boolean
  digest: TerminalScreenDigest
  listeners: Set<() => void>
}

const entries = new Map<string, ScreenEntry>()
let readTimer: ReturnType<typeof setTimeout> | null = null

function requireEntry(nodeId: string): ScreenEntry {
  let entry = entries.get(nodeId)
  if (!entry) {
    entry = {
      sessionId: '',
      isAgent: false,
      terminal: null,
      source: null,
      isStale: false,
      digest: EMPTY,
      listeners: new Set(),
    }
    entries.set(nodeId, entry)
  }
  return entry
}

function forgetUnusedEntry(nodeId: string, entry: ScreenEntry): void {
  if (!entry.terminal && entry.listeners.size === 0 && entries.get(nodeId) === entry) {
    entries.delete(nodeId)
  }
}

function readScreen(terminal: ReadableTerminal, isAgent: boolean): TerminalScreenDigest {
  const buffer = terminal.buffer.active
  const rows = Array.from({ length: terminal.rows }, (_, row) => {
    // From the live end of the buffer: scrolling back must not change what the card says.
    const line = buffer.getLine(buffer.baseY + row)
    return { text: line?.translateToString(true) ?? '', wrapped: line?.isWrapped ?? false }
  })
  const isFullScreen = buffer.type === 'alternate' && !isAgent
  return {
    ...summarizeTerminalScreen(rows, { isAgent, cursorRow: buffer.cursorY }),
    isFullScreen,
    isAtPrompt: !isAgent && !isFullScreen && isShellPrompt(rows[buffer.cursorY]?.text ?? ''),
    chrome: isAgent ? readAgentScreenChrome(rows.map(row => row.text)) : null,
  }
}

const sameTexts = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((text, index) => text === b[index])

function isSameText(a: TerminalScreenDigest, b: TerminalScreenDigest): boolean {
  return (
    a.dialogAt === b.dialogAt &&
    a.dialog?.text === b.dialog?.text &&
    sameTexts(a.dialog?.options ?? [], b.dialog?.options ?? []) &&
    sameTexts(a.lines, b.lines)
  )
}

function isSameState(a: TerminalScreenDigest, b: TerminalScreenDigest): boolean {
  return (
    a.isFullScreen === b.isFullScreen &&
    a.isAtPrompt === b.isAtPrompt &&
    a.chrome?.model === b.chrome?.model &&
    a.chrome?.tokens === b.chrome?.tokens &&
    a.chrome?.contextLeft === b.chrome?.contextLeft
  )
}

/** Before a session has started, its window shows what will be the beginning of its screen. */
const isAbout = (entry: ScreenEntry, sessionId: string): boolean =>
  entry.sessionId === sessionId || entry.sessionId === ''

function refresh(entry: ScreenEntry): void {
  entry.isStale = false
  entry.source = entry.terminal
  const next = entry.terminal ? readScreen(entry.terminal, entry.isAgent) : EMPTY
  const { lines, dialog } = entry.digest
  const keepsText = isSameText(entry.digest, next)
  if (!keepsText || !isSameState(entry.digest, next)) {
    // While only a meter moves the text stays the same object, and nobody reads it again.
    entry.digest = keepsText ? { ...next, lines, dialog } : next
    entry.listeners.forEach(listener => listener())
  }
}

/** One timer for all terminals, and only while one that somebody reads has printed something. */
function scheduleReading(): void {
  readTimer ??= setTimeout(() => {
    readTimer = null
    for (const entry of entries.values()) {
      if (entry.isStale && entry.listeners.size > 0) {
        refresh(entry)
      }
    }
  }, TERMINAL_SCREEN_DIGEST_INTERVAL_MS)
}

/** Makes a mounted terminal readable by the cards; the newest terminal of a window wins. */
export function observeTerminalScreen(nodeId: string, terminal: ReadableTerminal): () => void {
  const entry = requireEntry(nodeId)
  const markStale = (): void => {
    entry.isStale = true
    if (entry.listeners.size > 0) {
      scheduleReading()
    }
  }
  // A new terminal is blank until it prints: what the card says stays until then.
  entry.terminal = terminal
  entry.isStale = true
  const subscription = terminal.onWriteParsed?.(markStale)
  return () => {
    subscription?.dispose()
    if (entry.source === terminal) {
      entry.source = null
    }
    if (entry.terminal === terminal) {
      entry.terminal = null
      entry.isStale = false
      forgetUnusedEntry(nodeId, entry)
    }
  }
}

/** Nothing is read before the first subscriber; it gets the current screen at once. */
export function subscribeTerminalScreenDigest(
  nodeId: string,
  { sessionId, isAgent }: TerminalScreenReader,
  listener: () => void,
): () => void {
  const entry = requireEntry(nodeId)
  entry.listeners.add(listener)
  const isReadOtherwise = entry.isAgent !== isAgent
  // Also before there is a terminal: a card is often drawn before its session has started.
  entry.isAgent = isAgent
  if (!isAbout(entry, sessionId)) {
    // Another session took over the window, and its own terminal may not be there yet.
    entry.digest = EMPTY
    entry.isStale = entry.terminal !== entry.source
  } else if (isReadOtherwise && entry.terminal) {
    entry.isStale = true
  }
  entry.sessionId = sessionId
  if (entry.terminal && entry.isStale) {
    refresh(entry)
  }
  return () => {
    entry.listeners.delete(listener)
    forgetUnusedEntry(nodeId, entry)
  }
}

/** Empty for a session that has shown nothing yet, whatever the one before it left behind. */
export function readTerminalScreenDigest(nodeId: string, sessionId: string): TerminalScreenDigest {
  const entry = entries.get(nodeId)
  return entry && isAbout(entry, sessionId) ? entry.digest : EMPTY
}
