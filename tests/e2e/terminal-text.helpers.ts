import type { Page } from '@playwright/test'

/**
 * The lines of a terminal in view, whichever renderer draws them: xterm keeps the text, the DOM
 * renderer of a Linux runner and WebGL on macOS and Windows only paint it.
 */
export async function readTerminalText(page: Page, nodeId: string): Promise<string> {
  return await page.evaluate(
    id =>
      window.__opencoveTerminalSelectionTestApi?.getBufferText(id, '')?.viewportLines.join('\n') ??
      '',
    nodeId,
  )
}
