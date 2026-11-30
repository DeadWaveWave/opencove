import type { IDisposable, Terminal } from '@xterm/xterm'
import { notifyTerminalTitleChanged } from '../../utils/terminalTitleSignal'
import { isTerminalReplayParsing } from './terminalReplayGate'

// Status glyphs agents put before the title text (`✳`, spinner frames) change without a rename.
const LEADING_STATUS_GLYPHS = /^[^\p{L}\p{N}]+/u

/**
 * Claude Code retitles its terminal (OSC 0/2) on `/rename` and when it names the session,
 * neither of which ends a turn. The title text only says "re-read the session title"; the
 * title itself always comes from the provider's session catalog, and only agent windows
 * listen for it.
 */
export function observeTerminalTitle(terminal: Terminal, sessionId: string): IDisposable {
  if (typeof terminal.onTitleChange !== 'function') {
    return { dispose: () => undefined }
  }

  let lastText: string | null = null
  return terminal.onTitleChange(title => {
    if (isTerminalReplayParsing(terminal)) {
      return
    }

    const text = title.replace(LEADING_STATUS_GLYPHS, '').trim()
    if (text.length === 0 || text === lastText) {
      return
    }

    lastText = text
    notifyTerminalTitleChanged(sessionId)
  })
}
