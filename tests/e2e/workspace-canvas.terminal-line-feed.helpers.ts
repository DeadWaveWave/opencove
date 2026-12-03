import { expect, type Page } from '@playwright/test'
import { clearAndSeedWorkspace } from './workspace-canvas.helpers'

export const LINE_FEED_NODE_ID = 'terminal-line-feed'
/**
 * The marker is built by the program (the shell's `printf '%s_%s'`), never typed: a typed command is
 * echoed back, and an echoed marker would end the wait before the program has drawn anything.
 */
export const LINE_FEED_DONE_PARTS = ['OC_LINE_FEED', 'DONE'] as const
export const LINE_FEED_DONE_MARKER = LINE_FEED_DONE_PARTS.join('_')
export const LINE_ONE = 'line-one-........................'
export const LINE_TWO = 'line-two-........................'

/**
 * Rows 1 and 2 after `A`, a bare line feed (or cursor-down) and `B` were drawn at
 * row 1 column 21 and the cursor has stayed in its column: `B` belongs at row 2, column 22.
 */
export function expectedRowsAfterPartialRepaint(): { row1: string; row2: string } {
  return {
    row1: `${LINE_ONE.slice(0, 20)}A${LINE_ONE.slice(21)}`,
    row2: `${LINE_TWO.slice(0, 21)}B${LINE_TWO.slice(22)}`,
  }
}

export async function seedLineFeedTerminal(window: Page): Promise<string> {
  await clearAndSeedWorkspace(window, [
    {
      id: LINE_FEED_NODE_ID,
      title: LINE_FEED_NODE_ID,
      position: { x: 120, y: 120 },
      width: 680,
      height: 380,
    },
  ])
  const terminal = window.locator('.terminal-node').first()
  await expect(terminal.locator('.xterm')).toBeVisible()
  await expect
    .poll(
      async () =>
        await window.evaluate(
          id => window.__opencoveTerminalSelectionTestApi?.getRuntimeSessionId(id) ?? null,
          LINE_FEED_NODE_ID,
        ),
      { timeout: 15_000 },
    )
    .toBeTruthy()
  const sessionId = await window.evaluate(
    id => window.__opencoveTerminalSelectionTestApi?.getRuntimeSessionId(id) ?? null,
    LINE_FEED_NODE_ID,
  )
  // The shell has drawn its first prompt: it is ready to take a typed command.
  await expect
    .poll(async () => (await readViewportLines(window))[0] ?? '', { timeout: 20_000 })
    .not.toBe('')
  return sessionId!
}

export async function typeIntoTerminal(
  window: Page,
  sessionId: string,
  command: string,
): Promise<void> {
  await window.evaluate(
    async payload => {
      await window.opencoveApi.pty.write({
        sessionId: payload.sessionId,
        data: `${payload.command}\r`,
      })
    },
    { sessionId, command },
  )
}

export async function readViewportLines(window: Page): Promise<Array<string | null>> {
  return await window.evaluate(
    id => window.__opencoveTerminalSelectionTestApi?.getBufferText(id, '')?.viewportLines ?? [],
    LINE_FEED_NODE_ID,
  )
}

export async function waitForDoneMarker(window: Page): Promise<Array<string | null>> {
  await expect
    .poll(
      async () => (await readViewportLines(window)).some(l => l?.includes(LINE_FEED_DONE_MARKER)),
      {
        timeout: 20_000,
      },
    )
    .toBe(true)
  return await readViewportLines(window)
}

export async function readRawOutputWrites(window: Page): Promise<string[]> {
  return await window.evaluate(
    id =>
      (window.__opencoveTerminalSelectionTestApi?.getOutputWrites(id) ?? []).map(
        record => record.data,
      ),
    LINE_FEED_NODE_ID,
  )
}
