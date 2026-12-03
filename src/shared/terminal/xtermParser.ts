import { Unicode11Addon } from '@xterm/addon-unicode11'
import type { ITerminalOptions, Terminal } from '@xterm/xterm'
import type { TerminalWindowsPty } from '../contracts/dto'

/**
 * The one definition of how OpenCove's xterm instances parse PTY output.
 *
 * Two instances parse the same stream and must put every character in the same cell: the
 * renderer terminal and the main-process presentation mirror whose snapshots restore it. Anything
 * that changes which cells the parser writes belongs here, never inline at a construction site.
 * Renderer-only options (font, theme, renderer) stay with the renderer.
 */

export const TERMINAL_SCROLLBACK_LINES = 5000

/** The character-width table, as VS Code and Windows Terminal use. */
export const TERMINAL_UNICODE_VERSION = '11'

export type TerminalParserOptions = Required<
  Pick<ITerminalOptions, 'allowProposedApi' | 'convertEol' | 'scrollback'>
> &
  Pick<ITerminalOptions, 'windowsPty'>

export function createTerminalParserOptions(
  input: { windowsPty?: TerminalWindowsPty | null } = {},
): TerminalParserOptions {
  return {
    // The Unicode addon is a proposed API.
    allowProposedApi: true,
    // Never convert line feeds. xterm documents `convertEol` for data that does not come from a
    // PTY; a PTY already ends lines the way its program meant. A bare LF means "one row down, same
    // column": ConPTY has no tty layer to turn it into CR+LF and sends it for partial repaints, and
    // a Unix program may switch output processing off. Converting it moves the cursor to column 1,
    // so new text lands in the wrong cells and the old cells stay. Text OpenCove writes itself must
    // use CR+LF (see `localTerminalText`).
    convertEol: false,
    scrollback: TERMINAL_SCROLLBACK_LINES,
    ...(input.windowsPty ? { windowsPty: input.windowsPty } : {}),
  }
}

/** Addons and settings that change parsing; call once on each new terminal. */
export function activateTerminalParserAddons(terminal: Terminal): void {
  terminal.loadAddon(new Unicode11Addon())
  terminal.unicode.activeVersion = TERMINAL_UNICODE_VERSION
}

/**
 * Applies the PTY host's ConPTY answer to a terminal built before it was known. `undefined` is "the
 * host did not say" and changes nothing; `null` is a host without ConPTY. An equal value is not
 * written, so a terminal on the PTY host's own machine is never touched.
 */
export function syncTerminalWindowsPty(
  terminal: Pick<Terminal, 'options'>,
  hostWindowsPty: TerminalWindowsPty | null | undefined,
): void {
  if (hostWindowsPty === undefined) {
    return
  }
  const current = terminal.options.windowsPty
  if (
    current?.backend === hostWindowsPty?.backend &&
    current?.buildNumber === hostWindowsPty?.buildNumber
  ) {
    return
  }
  terminal.options.windowsPty = hostWindowsPty ? { ...hostWindowsPty } : {}
}
