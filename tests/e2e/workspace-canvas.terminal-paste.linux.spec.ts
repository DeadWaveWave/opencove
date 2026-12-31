import { expect, test, type Locator } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp } from './workspace-canvas.helpers'

const linuxOnly = process.platform !== 'linux'
const PASTED_TOKEN = 'OPENCOVE_LINUX_PASTE_TOKEN'

async function readTranscriptLines(terminal: Locator): Promise<string[]> {
  const transcript = await terminal.locator('.terminal-node__transcript').textContent()
  return (transcript ?? '').split(/\r?\n/u).map(line => line.trim())
}

test.describe('Workspace Canvas - Terminal Paste (Linux)', () => {
  test.skip(linuxOnly, 'Linux only')

  test('Ctrl+Shift+V pastes clipboard text into the terminal PTY', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await electronApp.evaluate(async ({ clipboard }) => {
        clipboard.clear()
        await clipboard.writeText('OPENCOVE_LINUX_PASTE_TOKEN')
      })

      await clearAndSeedWorkspace(window, [
        {
          id: 'node-paste-linux',
          title: 'terminal-paste-linux',
          position: { x: 120, y: 120 },
          width: 520,
          height: 320,
        },
      ])

      const terminal = window.locator('.terminal-node').first()
      await expect(terminal).toBeVisible()

      const xterm = terminal.locator('.xterm')
      await expect(xterm).toBeVisible()
      await xterm.click()
      await expect(terminal.locator('.xterm-helper-textarea')).toBeFocused()

      await window.keyboard.type('printf "%s\\n" "')
      await window.keyboard.press('Control+Shift+V')
      await window.keyboard.type('"')
      await window.keyboard.press('Enter')

      // The line the command printed. A paste that reaches the shell after Enter also shows the
      // text, but at the next prompt.
      await expect.poll(() => readTranscriptLines(terminal)).toContain(PASTED_TOKEN)
    } finally {
      await electronApp.close()
    }
  })
})
