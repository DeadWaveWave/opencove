import { expect, test } from '@playwright/test'
import { launchApp } from './workspace-canvas.helpers'
import {
  expectedRowsAfterPartialRepaint,
  LINE_FEED_DONE_PARTS,
  LINE_ONE,
  LINE_TWO,
  seedLineFeedTerminal,
  typeIntoTerminal,
  waitForDoneMarker,
} from './workspace-canvas.terminal-line-feed.helpers'

const linuxOnly = process.platform !== 'linux'

test.describe('Workspace Canvas - Terminal line feeds (Linux)', () => {
  test.skip(linuxOnly, 'Linux only')

  test('a bare line feed from a PTY without output processing keeps its column', async () => {
    const { electronApp, window } = await launchApp()

    try {
      const sessionId = await seedLineFeedTerminal(window)

      // `stty -opost` turns the tty's LF to CR+LF translation off, so the program's bare
      // line feeds reach the terminal as written, as ConPTY's cursor moves do on Windows.
      // The same command line restores the setting before the prompt returns.
      await typeIntoTerminal(
        window,
        sessionId,
        [
          'stty -opost',
          // The marker is two printf arguments, so the echo of this command line cannot contain it.
          `printf '\\033[2J\\033[H${LINE_ONE}\\r\\n${LINE_TWO}\\033[1;21HA\\nB\\033[4;1H%s_%s' ${LINE_FEED_DONE_PARTS.join(' ')}`,
          'stty opost',
        ].join('; '),
      )

      const lines = await waitForDoneMarker(window)
      const expected = expectedRowsAfterPartialRepaint()
      expect(lines[0]).toBe(expected.row1)
      expect(lines[1]).toBe(expected.row2)
    } finally {
      await electronApp.close()
    }
  })
})
