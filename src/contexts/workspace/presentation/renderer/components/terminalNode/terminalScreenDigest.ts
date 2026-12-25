import { summarizeTerminalScreen, type TerminalScreenText } from './terminalScreenText'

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
}

/** Text on a card may lag behind the terminal by this much, whatever the terminal prints. */
export const TERMINAL_SCREEN_DIGEST_INTERVAL_MS = 750

const EMPTY: TerminalScreenDigest = { lines: [], dialog: null, isFullScreen: false }

interface ScreenEntry {
  terminal: ReadableTerminal | null
  isAgent: boolean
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
    entry = { terminal: null, isAgent: false, isStale: false, digest: EMPTY, listeners: new Set() }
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
  return {
    ...summarizeTerminalScreen(rows, { isAgent, cursorRow: buffer.cursorY }),
    isFullScreen: buffer.type === 'alternate' && !isAgent,
  }
}

const sameTexts = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((text, index) => text === b[index])

function isSameDigest(a: TerminalScreenDigest, b: TerminalScreenDigest): boolean {
  return (
    a.isFullScreen === b.isFullScreen &&
    a.dialog?.text === b.dialog?.text &&
    sameTexts(a.dialog?.options ?? [], b.dialog?.options ?? []) &&
    sameTexts(a.lines, b.lines)
  )
}

function refresh(entry: ScreenEntry): void {
  entry.isStale = false
  const next = entry.terminal ? readScreen(entry.terminal, entry.isAgent) : EMPTY
  if (!isSameDigest(entry.digest, next)) {
    entry.digest = next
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
  isAgent: boolean,
  listener: () => void,
): () => void {
  const entry = requireEntry(nodeId)
  entry.listeners.add(listener)
  const isReadOtherwise = entry.isAgent !== isAgent
  // Also before there is a terminal: a card is often drawn before its session has started.
  entry.isAgent = isAgent
  if (entry.terminal && (entry.isStale || isReadOtherwise)) {
    refresh(entry)
  }
  return () => {
    entry.listeners.delete(listener)
    forgetUnusedEntry(nodeId, entry)
  }
}

export function readTerminalScreenDigest(nodeId: string): TerminalScreenDigest {
  return entries.get(nodeId)?.digest ?? EMPTY
}
