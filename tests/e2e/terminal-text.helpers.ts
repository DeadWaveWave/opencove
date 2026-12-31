import type { Page } from '@playwright/test'

/**
 * The lines of a terminal in view, whichever renderer draws them: xterm keeps the text, the DOM
 * renderer of a Linux runner and WebGL on macOS and Windows only paint it. A line that wraps at the
 * edge is one line: where it wraps depends on the prompt of the machine.
 */
export async function readTerminalText(page: Page, nodeId: string): Promise<string> {
  return await page.evaluate(id => {
    const buffer = window.__opencoveTerminalSelectionTestApi?.getBufferText(id, '')
    return (buffer?.viewportLines ?? [])
      .map((line, row) => (row === 0 || buffer?.viewportWrapped[row] ? '' : '\n') + (line ?? ''))
      .join('')
  }, nodeId)
}
