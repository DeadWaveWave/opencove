import type { Page } from '@playwright/test'
import { Terminal } from '@xterm/xterm'
import { afterEach, expect, it, vi } from 'vitest'
import { readTerminalBufferTextForTest } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalRenderTestProbe'
import { readTerminalText } from '../../e2e/terminal-text.helpers'

const page = {
  evaluate: async (read: (id: string) => string, id: string) => read(id),
} as unknown as Page

afterEach(() => vi.unstubAllGlobals())

async function readAfter(output: string): Promise<string> {
  const terminal = new Terminal({ allowProposedApi: true, cols: 20, rows: 4 })
  vi.stubGlobal('window', {
    __opencoveTerminalSelectionTestApi: {
      getBufferText: (_id: string, marker: string) =>
        readTerminalBufferTextForTest(terminal, marker),
    },
  })
  try {
    await new Promise<void>(resolve => terminal.write(output, resolve))
    return await readTerminalText(page, 'terminal')
  } finally {
    terminal.dispose()
  }
}

// How long the prompt is depends on the machine, so any typed text can meet the edge.
it.each([3, 8, 9, 10, 15])('reads a typed line whole behind a prompt of %i columns', async size => {
  const line = `${'$'.padStart(size - 1, 'p')} echo before after`
  expect((await readAfter(`first\r\n${line}\r\nlast`)).trimEnd()).toBe(`first\n${line}\nlast`)
})
