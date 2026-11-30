type TerminalTitleListener = (sessionId: string) => void

const listeners = new Set<TerminalTitleListener>()

/** A live terminal changed its title. For an agent, its provider session may have been renamed. */
export function notifyTerminalTitleChanged(sessionId: string): void {
  for (const listener of listeners) {
    listener(sessionId)
  }
}

export function onTerminalTitleChanged(listener: TerminalTitleListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
