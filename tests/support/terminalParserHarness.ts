import type { Terminal } from '@xterm/xterm'
import { createMountedXtermSession } from '../../src/contexts/workspace/presentation/renderer/components/terminalNode/xtermSession'
import { TerminalPresentationSession } from '../../src/platform/terminal/presentation/TerminalPresentationSession'
import type { TerminalWindowsPty } from '../../src/shared/contracts/dto'

export type CellGrid = { rows: string[]; wrapped: boolean[]; cursor: { x: number; y: number } }

/** The renderer's real xterm factory, unopened: parser options and addons are the production ones. */
export function createRendererTerminal(options: {
  cols: number
  rows: number
  windowsPty?: TerminalWindowsPty | null
}): { terminal: Terminal; dispose: () => void } {
  const session = createMountedXtermSession({
    nodeId: 'parser-harness',
    ownerId: 'parser-harness:session',
    sessionIdForDiagnostics: 'parser-harness',
    nodeKindForDiagnostics: 'terminal',
    titleForDiagnostics: 'terminal',
    terminalProvider: null,
    terminalThemeMode: 'sync-with-ui',
    isTestEnvironment: true,
    container: null,
    initialDimensions: { cols: options.cols, rows: options.rows },
    windowsPty: options.windowsPty ?? null,
    cursorBlink: false,
    disableStdin: false,
    fontSize: 13,
    fontFamily: null,
    bindSearchAddonToFind: () => () => undefined,
    syncTerminalSize: () => undefined,
    diagnosticsEnabled: false,
    logTerminalDiagnostics: () => undefined,
  })
  return { terminal: session.terminal, dispose: () => session.dispose() }
}

export function writeAndWait(terminal: Terminal, data: string): Promise<void> {
  return new Promise<void>(resolve => terminal.write(data, resolve))
}

/** Every row of the active buffer as characters per cell (a wide cell's tail is the empty string). */
export function readCellGrid(terminal: Terminal): CellGrid {
  const buffer = terminal.buffer.active
  const rows: string[] = []
  const wrapped: boolean[] = []
  for (let y = 0; y < buffer.length; y += 1) {
    const line = buffer.getLine(y)
    const cells: string[] = []
    for (let x = 0; x < terminal.cols; x += 1) {
      const cell = line?.getCell(x)
      const chars = cell?.getChars() ?? ''
      cells.push(cell?.getWidth() === 0 ? '' : chars === '' ? ' ' : chars)
    }
    rows.push(cells.join('|'))
    wrapped.push(line?.isWrapped ?? false)
  }
  return { rows, wrapped, cursor: { x: buffer.cursorX, y: buffer.cursorY } }
}

export function readCell(terminal: Terminal, row: number, column: number): string {
  return (
    terminal.buffer.active
      .getLine(row - 1)
      ?.getCell(column - 1)
      ?.getChars() ?? ''
  )
}

/** The main-process mirror, fed through its public output path. */
export async function mirrorAfter(
  data: string,
  options: { cols: number; rows: number },
  windowsPty?: TerminalWindowsPty | null,
): Promise<{ session: TerminalPresentationSession; terminal: Terminal }> {
  const session = new TerminalPresentationSession({
    sessionId: 'parser-harness',
    ...options,
    // The test machine is not Windows: an unspecified mirror must not pick up a host-specific value.
    windowsPty: windowsPty ?? null,
  })
  await session.applyOutput(1, data)
  const terminal = (session as unknown as { terminal: Terminal }).terminal
  return { session, terminal }
}
