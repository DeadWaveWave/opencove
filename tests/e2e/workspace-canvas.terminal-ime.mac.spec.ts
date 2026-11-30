import { expect, test } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp } from './workspace-canvas.helpers'
import { buildNodeEvalCommand } from './workspace-canvas.testUtils'

test.describe('Terminal IME caret (macOS)', () => {
  test.skip(process.platform !== 'darwin', 'macOS native textarea editing commands')

  test('sends composed Chinese after Option+Left instead of the previous line tail', async () => {
    const { electronApp, window } = await launchApp()
    try {
      await clearAndSeedWorkspace(window, [
        {
          id: 'ime-caret',
          title: 'IME input',
          position: { x: 120, y: 120 },
          width: 640,
          height: 360,
        },
      ])
      const terminal = window.locator('.terminal-node').first()
      await terminal.locator('.xterm').click()
      await window.keyboard.type(
        buildNodeEvalCommand(`
          process.stdin.setRawMode(true);
          process.stdin.resume();
          let received = Buffer.alloc(0);
          process.stdin.on('data', chunk => {
            received = Buffer.concat([received, chunk]);
            process.stdout.write('INPUT_HEX:' + received.toString('hex') + '\\r\\n');
            if (chunk.includes(3)) process.exit();
          });
          process.stdout.write('IME_READY\\r\\n');
        `),
      )
      await window.keyboard.press('Enter')
      await expect(terminal).toContainText('IME_READY')

      const textarea = terminal.locator('.xterm-helper-textarea')
      await expect(textarea).toBeFocused()
      const cdp = await window.context().newCDPSession(window)
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-reduced-motion', value: 'reduce' },
          { name: 'prefers-reduced-transparency', value: 'reduce' },
        ],
      })
      const compose = async (text: string): Promise<void> => {
        await cdp.send('Input.imeSetComposition', {
          text,
          selectionStart: text.length,
          selectionEnd: text.length,
        })
        await cdp.send('Input.insertText', { text })
      }
      const readTextarea = () =>
        textarea.evaluate((element: HTMLTextAreaElement) => ({
          value: element.value,
          start: element.selectionStart,
          end: element.selectionEnd,
        }))
      const initial = '你好世界今天'
      const inserted = '很好'
      const hex = (text: string): string => Buffer.from(text).toString('hex')
      await compose(initial)
      await expect(terminal).toContainText(`INPUT_HEX:${hex(initial)}`)
      expect(await readTextarea()).toEqual({ value: initial, start: 6, end: 6 })

      // Playwright sends the macOS moveWordLeft editing command with this real key event.
      await window.keyboard.press('Alt+ArrowLeft')
      const afterShortcut = await readTextarea()
      await expect(terminal).toContainText(`INPUT_HEX:${hex(initial + '\x1bb')}`)
      await compose(inserted)
      try {
        await expect(terminal).toContainText(`INPUT_HEX:${hex(initial + '\x1bb' + inserted)}`)
        expect(afterShortcut).toEqual({ value: initial, start: 6, end: 6 })
        expect(await readTextarea()).toEqual({ value: initial + inserted, start: 8, end: 8 })
      } finally {
        await test.info().attach('ime-caret-and-pty-bytes', {
          body: JSON.stringify(
            {
              afterShortcut,
              afterComposition: await readTextarea(),
              expectedHex: hex(initial + '\x1bb' + inserted),
              terminalOutput: await terminal.innerText(),
            },
            null,
            2,
          ),
          contentType: 'application/json',
        })
        await cdp.detach()
      }
      await window.keyboard.press('Control+C')
    } finally {
      await electronApp.close()
    }
  })
})
