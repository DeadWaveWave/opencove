// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import { createTerminalHydrationRouter } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/hydrationRouter'
import { hydrateTerminalFromSnapshot } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/hydrateFromSnapshot'
import { replayBufferedHydrationOutput } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/replayBufferedHydrationOutput'
import {
  formatProcessExitNotice,
  localTerminalText,
} from '../../../src/shared/terminal/localTerminalText'
import { createRendererTerminal, readCell, writeAndWait } from '../../support/terminalParserHarness'

const GRID = { cols: 30, rows: 8 }
const disposers: Array<() => void> = []

afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  vi.unstubAllGlobals()
})

async function terminalWithPromptText(text: string): Promise<Terminal> {
  const renderer = createRendererTerminal(GRID)
  disposers.push(renderer.dispose)
  await writeAndWait(renderer.terminal, text)
  return renderer.terminal
}

describe('localTerminalText', () => {
  it.each([
    ['a bare line feed', 'a\nb', 'a\r\nb'],
    ['a CR+LF pair', 'a\r\nb', 'a\r\nb'],
    ['several line feeds', '\n\nx\n', '\r\n\r\nx\r\n'],
    ['no line break', 'abc', 'abc'],
  ])('writes %s as CR+LF', (_name, input, expected) => {
    expect(localTerminalText(input)).toBe(expected)
  })

  it('starts a multi-line text at column 1 of each row in a terminal that does not convert line feeds', async () => {
    const terminal = await terminalWithPromptText('prompt$ ')
    await writeAndWait(terminal, localTerminalText('one\ntwo'))

    expect(readCell(terminal, 2, 1)).toBe('t')
    expect(terminal.buffer.active.getLine(1)?.translateToString(true)).toBe('two')
  })
})

describe('local writers start their text at column 1', () => {
  it('formatProcessExitNotice', async () => {
    const terminal = await terminalWithPromptText('last output')
    await writeAndWait(terminal, formatProcessExitNotice(3))

    expect(terminal.buffer.active.getLine(1)?.translateToString(true)).toBe(
      '[process exited with code 3]',
    )
  })

  it('formatProcessExitNotice holds no bare line feed', () => {
    expect(formatProcessExitNotice(3)).not.toMatch(/(?<!\r)\n/)
    expect(formatProcessExitNotice(null)).not.toMatch(/(?<!\r)\n/)
  })

  it('the hydration router writes the exit notice through the output scheduler', async () => {
    vi.stubGlobal('requestAnimationFrame', ((callback: FrameRequestCallback) => {
      callback(0)
      return 1
    }) as typeof requestAnimationFrame)
    const written: string[] = []
    const router = createTerminalHydrationRouter({
      terminal: { reset: vi.fn(), write: vi.fn() } as never,
      outputScheduler: { handleChunk: (data: string) => written.push(data) },
      shouldReplaceAgentPlaceholderAfterHydration: () => false,
      shouldDeferHydratedRedrawChunks: () => false,
      scrollbackBuffer: { set: vi.fn(), append: vi.fn() },
      committedScrollbackBuffer: { set: vi.fn(), append: vi.fn(), snapshot: vi.fn(() => '') },
      recordCommittedScreenState: vi.fn(),
      scheduleTranscriptSync: vi.fn(),
      ptyWriteQueue: { flush: vi.fn() },
      markScrollbackDirty: vi.fn(),
      logHydrated: vi.fn(),
      syncTerminalSize: vi.fn(),
      onRevealed: vi.fn(),
      isDisposed: () => false,
    })
    router.finalizeHydration('')
    router.handleExit(7)

    const terminal = await terminalWithPromptText('last output')
    await writeAndWait(terminal, written.join(''))

    expect(written.join('')).not.toMatch(/(?<!\r)\n/)
    expect(terminal.buffer.active.getLine(1)?.translateToString(true)).toBe(
      '[process exited with code 7]',
    )
  })

  it('the buffered hydration replay writes the exit notice', async () => {
    const terminal = await terminalWithPromptText('last output')
    replayBufferedHydrationOutput({
      terminal,
      rawSnapshot: '',
      bufferedData: '',
      bufferedExitCode: 9,
      scrollbackBuffer: { append: vi.fn() },
      committedScrollbackBuffer: { append: vi.fn(), snapshot: () => '' },
      onCommittedScreenState: vi.fn(),
    })
    await writeAndWait(terminal, '')

    expect(terminal.buffer.active.getLine(1)?.translateToString(true)).toBe(
      '[process exited with code 9]',
    )
  })

  it('the epoch transition moves the new screen to column 1', async () => {
    const terminal = await terminalWithPromptText('OLD_PROMPT')
    const writes: string[] = []
    const write = terminal.write.bind(terminal)
    vi.spyOn(terminal, 'write').mockImplementation((data, callback) => {
      if (typeof data === 'string' && data.length > 0) {
        writes.push(data)
      }
      write(data, callback)
    })

    await hydrateTerminalFromSnapshot({
      attachPromise: Promise.resolve(),
      sessionId: 'new-shell-epoch',
      terminal,
      kind: 'terminal',
      runtimeEpochChanged: true,
      cachedScreenState: null,
      persistedSnapshot: 'OLD_PROMPT',
      presentationSnapshotPromise: Promise.resolve({
        sessionId: 'new-shell-epoch',
        epoch: 2,
        appliedSeq: 1,
        presentationRevision: 1,
        cols: GRID.cols,
        rows: GRID.rows,
        bufferKind: 'normal',
        cursor: { x: 0, y: 0 },
        title: 'shell',
        serializedScreen: '\x1b[HNEW_PROMPT',
      }),
      takePtySnapshot: vi.fn(async () => ({ data: 'NEW_PROMPT' })),
      isDisposed: () => false,
      onHydratedWriteCommitted: vi.fn(),
      finalizeHydration: vi.fn(),
    })

    expect(writes.join('')).not.toMatch(/(?<!\r)\n/)
    expect(
      terminal.buffer.active.getLine(terminal.buffer.active.baseY)?.translateToString(true),
    ).toBe('NEW_PROMPT')
  })
})
