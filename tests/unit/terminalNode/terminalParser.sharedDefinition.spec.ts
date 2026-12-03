import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TerminalPresentationSession } from '../../../src/platform/terminal/presentation/TerminalPresentationSession'
import {
  activateTerminalParserAddons,
  createTerminalParserOptions,
  TERMINAL_SCROLLBACK_LINES,
} from '../../../src/shared/terminal/xtermParser'
import { createRendererTerminal, readCell, writeAndWait } from '../../support/terminalParserHarness'

vi.mock('../../../src/shared/terminal/xtermParser', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/shared/terminal/xtermParser')>()
  return {
    ...actual,
    createTerminalParserOptions: vi.fn(actual.createTerminalParserOptions),
    activateTerminalParserAddons: vi.fn(actual.activateTerminalParserAddons),
  }
})

const WINDOWS_PTY = { backend: 'conpty', buildNumber: 26200 } as const
const disposers: Array<() => void> = []

afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  vi.clearAllMocks()
})

describe('shared terminal parser definition', () => {
  it.each([[{}], [{ windowsPty: null }], [{ windowsPty: WINDOWS_PTY }]])(
    'never converts line feeds (%j)',
    input => {
      expect(createTerminalParserOptions(input).convertEol).toBe(false)
    },
  )

  it('passes windowsPty through only when there is one', () => {
    expect(createTerminalParserOptions({ windowsPty: WINDOWS_PTY }).windowsPty).toEqual(WINDOWS_PTY)
    expect(createTerminalParserOptions({ windowsPty: null })).not.toHaveProperty('windowsPty')
    expect(createTerminalParserOptions().scrollback).toBe(TERMINAL_SCROLLBACK_LINES)
  })

  it('a terminal built from it keeps the column on a bare line feed', async () => {
    const terminal = new Terminal({ cols: 40, rows: 4, ...createTerminalParserOptions() })
    disposers.push(() => terminal.dispose())
    activateTerminalParserAddons(terminal)

    await writeAndWait(terminal, 'line-one-.......\r\nline-two-.......\x1b[1;12HA\nB')

    expect(readCell(terminal, 2, 13)).toBe('B')
    expect(readCell(terminal, 2, 1)).toBe('l')
  })
})

describe('both xterm instances are built from the shared definition', () => {
  it('the main-process mirror', () => {
    const session = new TerminalPresentationSession({
      sessionId: 'shared-definition',
      windowsPty: WINDOWS_PTY,
    })
    disposers.push(() => session.dispose())
    const terminal = (session as unknown as { terminal: Terminal }).terminal

    expect(createTerminalParserOptions).toHaveBeenCalledWith({ windowsPty: WINDOWS_PTY })
    expect(activateTerminalParserAddons).toHaveBeenCalledWith(terminal)
    expect(terminal.options.convertEol).toBe(false)
  })

  it('the renderer terminal', () => {
    const renderer = createRendererTerminal({ cols: 20, rows: 4, windowsPty: WINDOWS_PTY })
    disposers.push(renderer.dispose)

    expect(createTerminalParserOptions).toHaveBeenCalledWith({ windowsPty: WINDOWS_PTY })
    expect(activateTerminalParserAddons).toHaveBeenCalledWith(renderer.terminal)
    expect(renderer.terminal.options.convertEol).toBe(false)
  })
})

describe('parser options live in one place', () => {
  function listSources(directory: string): string[] {
    return readdirSync(directory).flatMap(entry => {
      const full = path.join(directory, entry)
      return statSync(full).isDirectory()
        ? listSources(full)
        : /\.(ts|tsx)$/.test(entry)
          ? [full]
          : []
    })
  }

  it('no production file other than the shared definition names `convertEol`', () => {
    const root = path.resolve(__dirname, '../../../src')
    const offenders = listSources(root)
      .filter(file => !file.endsWith(path.join('shared', 'terminal', 'xtermParser.ts')))
      .filter(file => /\bconvertEol\b/.test(readFileSync(file, 'utf8')))
      .map(file => path.relative(root, file))

    expect(offenders).toEqual([])
  })
})
