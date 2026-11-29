/**
 * Dispatched on `window`, synchronously, before the shell produces the persisted state (beforeunload,
 * `flushPersistNow`, quit). The shell also dispatches it when it unmounts, but by then the canvas has
 * unmounted first, so the canvas's own effect cleanup covers its unmount. Whatever holds a write that is still waiting for its timer
 * answers it by writing now: a terminal publishes its scrollback, and the canvas's viewport commit
 * writes a camera that has not settled yet (#647 S8). The event string is the terminal's original
 * one; only the name changed with its second listener.
 */
export const CANVAS_PENDING_WRITES_FLUSH_EVENT = 'opencove:terminal-flush-scrollback'
