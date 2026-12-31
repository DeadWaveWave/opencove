// @vitest-environment happy-dom
import { SerializeAddon } from '@xterm/addon-serialize'
import { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it } from 'vitest'
import { writeTerminalReplayAsync } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalReplayGate'
import {
  createRendererTerminal,
  mirrorAfter,
  readCellGrid,
  writeAndWait,
} from '../../support/terminalParserHarness'
import { syncTerminalWindowsPty } from '../../../src/shared/terminal/xtermParser'

const GRID = { cols: 24, rows: 8 }

// Each sequence must land in the same cells whichever xterm instance parses it.
const SEQUENCES: Array<[string, string]> = [
  ['bare line feed', 'ab\ncd\n\nef'],
  ['carriage return and line feed', 'ab\r\ncd\r\n\r\nef'],
  ['partial repaint with an absolute move', '\x1b[2J\x1b[Hone\r\ntwo\x1b[1;10HA\nB\x1b[4;1H'],
  ['emoji that are wider in Unicode 11 than 6', 'a✅b✨c|\r\n\u{1F680}d⌛e|'],
  ['variation selector 16', '⚠️x|\r\n❤️y|'],
  ['a wide CJK line that wraps', '你好世界 abc 你好世界你好世界你好'],
]

const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
})

describe('mirror and renderer parse the same PTY output into the same cells', () => {
  it.each(SEQUENCES)('%s', async (_name, data) => {
    const { session, terminal: mirror } = await mirrorAfter(data, GRID)
    disposers.push(() => session.dispose())
    const renderer = createRendererTerminal(GRID)
    disposers.push(renderer.dispose)
    await writeAndWait(renderer.terminal, data)

    expect(readCellGrid(mirror)).toEqual(readCellGrid(renderer.terminal))
  })
})

describe('both parsers share the ConPTY wrapping heuristics', () => {
  // Below build 21376 xterm infers soft wraps from the cursor position, so a line that fills the row
  // before a line feed is marked as wrapped. The two instances must agree, or a snapshot differs.
  const OLD_CONPTY = { backend: 'conpty', buildNumber: 19045 } as const
  const FULL_ROW_THEN_LINE = `${'A'.repeat(GRID.cols)}\r\nB`

  it('mark the same rows as wrapped', async () => {
    const { session, terminal: mirror } = await mirrorAfter(FULL_ROW_THEN_LINE, GRID, OLD_CONPTY)
    disposers.push(() => session.dispose())
    const renderer = createRendererTerminal({ ...GRID, windowsPty: OLD_CONPTY })
    disposers.push(renderer.dispose)
    await writeAndWait(renderer.terminal, FULL_ROW_THEN_LINE)

    expect(readCellGrid(mirror)).toEqual(readCellGrid(renderer.terminal))
    expect(readCellGrid(renderer.terminal).wrapped.slice(0, 2)).toEqual([false, true])
  })
})

describe('the renderer takes windowsPty from the PTY host, not from its own machine', () => {
  const OLD_CONPTY = { backend: 'conpty', buildNumber: 19045 } as const
  const FULL_ROW_THEN_LINE = `${'A'.repeat(GRID.cols)}\r\nB`

  async function rendererAfterHostSync(options: {
    host: typeof OLD_CONPTY | null
    clientMeta: typeof OLD_CONPTY | null
  }) {
    const { session, terminal: mirror } = await mirrorAfter(FULL_ROW_THEN_LINE, GRID, options.host)
    disposers.push(() => session.dispose())
    const renderer = createRendererTerminal({ ...GRID, windowsPty: options.clientMeta })
    disposers.push(renderer.dispose)
    // The renderer receives the mirror's own report, as it does through the presentation snapshot.
    const snapshot = await session.snapshot()
    syncTerminalWindowsPty(renderer.terminal, snapshot.windowsPty)
    await writeAndWait(renderer.terminal, FULL_ROW_THEN_LINE)
    return { mirror, renderer: renderer.terminal }
  }

  it('a macOS client on a Windows host wraps as the host mirror does', async () => {
    const { mirror, renderer } = await rendererAfterHostSync({ host: OLD_CONPTY, clientMeta: null })

    expect(renderer.options.windowsPty).toEqual(OLD_CONPTY)
    expect(readCellGrid(renderer)).toEqual(readCellGrid(mirror))
    expect(readCellGrid(renderer).wrapped.slice(0, 2)).toEqual([false, true])
  })

  it('a Windows client on a Linux host wraps as the host mirror does', async () => {
    const { mirror, renderer } = await rendererAfterHostSync({ host: null, clientMeta: OLD_CONPTY })

    expect(renderer.options.windowsPty?.backend).toBeUndefined()
    expect(readCellGrid(renderer)).toEqual(readCellGrid(mirror))
    expect(readCellGrid(renderer).wrapped.slice(0, 2)).toEqual([false, false])
  })
})

describe('both parsers use Unicode 11 character widths', () => {
  it.each([
    [
      'main-process mirror',
      async (data: string) => {
        const { session, terminal } = await mirrorAfter(data, GRID)
        disposers.push(() => session.dispose())
        return terminal
      },
    ],
    [
      'renderer terminal',
      async (data: string) => {
        const renderer = createRendererTerminal(GRID)
        disposers.push(renderer.dispose)
        await writeAndWait(renderer.terminal, data)
        return renderer.terminal
      },
    ],
  ])('%s: U+2705 advances the cursor by two cells', async (_name, open) => {
    const terminal = await open('a\u2705')

    expect(terminal.buffer.active.cursorX).toBe(3)
  })
})

describe('serialized screens survive the move between parsers', () => {
  it.each(SEQUENCES)(
    'a mirror snapshot of "%s" hydrates a fresh renderer to the same cells',
    async (_name, data) => {
      const { session, terminal: mirror } = await mirrorAfter(data, GRID)
      disposers.push(() => session.dispose())
      const snapshot = await session.snapshot()
      const fresh = createRendererTerminal(GRID)
      disposers.push(fresh.dispose)

      await writeTerminalReplayAsync(fresh.terminal, snapshot.serializedScreen)

      expect(readCellGrid(fresh.terminal).rows.slice(0, GRID.rows)).toEqual(
        readCellGrid(mirror).rows.slice(0, GRID.rows),
      )
      expect(snapshot.serializedScreen).not.toMatch(/(?<!\r)\n/)
    },
  )
})

/** The mirror as it was before the line-feed fix: converted line feeds, no Unicode 11 table. */
function createLegacyMirror(): { terminal: Terminal; serialize: () => string } {
  const terminal = new Terminal({
    ...GRID,
    allowProposedApi: true,
    convertEol: true,
    scrollback: 5_000,
  })
  const addon = new SerializeAddon()
  terminal.loadAddon(addon)
  disposers.push(() => terminal.dispose())
  return { terminal, serialize: () => addon.serialize() }
}

describe('data written before the line-feed fix still restores', () => {
  // Raw PTY output of a Unix tty already has CR+LF; only such data was ever persisted for replay.
  const RAW_PTY_OUTPUT = 'prompt$ ls\r\nfile-a  file-b\r\n\x1b[1;32mok\x1b[0m\r\n✅ done\r\n'

  it('replays raw PTY output into the same cells as the previous setting', async () => {
    const legacy = createLegacyMirror()
    await writeAndWait(legacy.terminal, RAW_PTY_OUTPUT)
    const renderer = createRendererTerminal(GRID)
    disposers.push(renderer.dispose)
    await writeAndWait(renderer.terminal, RAW_PTY_OUTPUT)

    // The emoji row differs by design (Unicode 11); every other row must be identical.
    const before = readCellGrid(legacy.terminal).rows
    const after = readCellGrid(renderer.terminal).rows
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3))
  })

  it('restores a serialized screen written by the previous mirror', async () => {
    const legacy = createLegacyMirror()
    await writeAndWait(legacy.terminal, RAW_PTY_OUTPUT.replace('✅ ', 'v '))
    const serialized = legacy.serialize()
    const renderer = createRendererTerminal(GRID)
    disposers.push(renderer.dispose)

    await writeTerminalReplayAsync(renderer.terminal, serialized)

    expect(serialized).not.toMatch(/(?<!\r)\n/)
    expect(readCellGrid(renderer.terminal).rows.slice(0, GRID.rows)).toEqual(
      readCellGrid(legacy.terminal).rows.slice(0, GRID.rows),
    )
  })
})
