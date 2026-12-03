import { expect, test } from '@playwright/test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { buildNodeEvalCommand, launchApp, removePathWithRetry } from './workspace-canvas.helpers'
import {
  expectedRowsAfterPartialRepaint,
  LINE_FEED_DONE_MARKER,
  LINE_ONE,
  LINE_TWO,
  readRawOutputWrites,
  seedLineFeedTerminal,
  typeIntoTerminal,
  waitForDoneMarker,
} from './workspace-canvas.terminal-line-feed.helpers'

const windowsOnly = process.platform !== 'win32'

// Prints two rows, then repaints one cell and moves down with a cursor-down: ConPTY decides how to
// pass that move on to the terminal (a bare line feed or an absolute position).
const PARTIAL_REPAINT_PROGRAM = [
  `process.stdout.write(${JSON.stringify(`\x1b[2J\x1b[H${LINE_ONE}\r\n${LINE_TWO}`)});`,
  `setTimeout(() => process.stdout.write(${JSON.stringify('\x1b[1;21HA\x1b[1BB')}), 300);`,
  `setTimeout(() => process.stdout.write(${JSON.stringify(`\x1b[4;1H${LINE_FEED_DONE_MARKER}`)}), 700);`,
  'setTimeout(() => process.exit(0), 900);',
].join('')

test.describe('Workspace Canvas - Terminal line feeds (Windows)', () => {
  test.skip(windowsOnly, 'Windows only')

  test('a partial repaint through ConPTY lands in the cells the program meant', async () => {
    const testInfo = test.info()
    const { electronApp, window } = await launchApp()
    const directory = await mkdtemp(path.join(tmpdir(), 'opencove-line-feed-'))

    try {
      const scriptPath = path.join(directory, 'repaint.cjs')
      await writeFile(scriptPath, PARTIAL_REPAINT_PROGRAM)
      const sessionId = await seedLineFeedTerminal(window)

      await typeIntoTerminal(
        window,
        sessionId,
        buildNodeEvalCommand(`require(${JSON.stringify(scriptPath)})`),
      )

      try {
        const lines = await waitForDoneMarker(window)
        const expected = expectedRowsAfterPartialRepaint()
        expect(lines[0]).toBe(expected.row1)
        expect(lines[1]).toBe(expected.row2)
      } finally {
        // Evidence for the pull request, attached on pass and on failure alike, not an assertion:
        // did ConPTY send a bare line feed?
        const writes = await readRawOutputWrites(window).catch(() => [])
        const bareLineFeeds = writes.filter(data => /(?<!\r)\n/.test(data))
        await testInfo.attach('conpty-bare-line-feed.json', {
          body: JSON.stringify(
            {
              writeCount: writes.length,
              writesWithBareLineFeed: bareLineFeeds.length,
              sample: bareLineFeeds.slice(0, 3).map(data => JSON.stringify(data.slice(-200))),
            },
            null,
            2,
          ),
          contentType: 'application/json',
        })
      }
    } finally {
      await electronApp.close()
      await removePathWithRetry(directory)
    }
  })
})
