import { expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clearAndSeedWorkspace,
  clickHeaderDragSurface,
  launchApp,
} from './workspace-canvas.helpers'

/** Presses Cmd (macOS) or Ctrl plus the key, as the keyboard does: Main sees it first. */
export async function sendAppKey(
  app: ElectronApplication,
  key: string,
  { shift = false }: { shift?: boolean } = {},
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, { keyCode, withShift }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      const modifiers: Array<'meta' | 'control' | 'shift'> = [
        process.platform === 'darwin' ? 'meta' : 'control',
        ...(withShift ? (['shift'] as const) : []),
      ]
      contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
      contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
    },
    { keyCode: key, withShift: shift },
  )
}

/** The chord that closes a window from anywhere, a focused terminal included. */
const closesFromTerminal = { shift: process.platform !== 'darwin' }

export function applicationShortcutTests(): void {
  for (const kind of ['terminal', 'note'] as const) {
    test(`close shortcut closes a ${kind} while typing without canvas selection`, async () => {
      const { electronApp, window } = await launchApp()
      try {
        await clearAndSeedWorkspace(window, [
          {
            id: 'input-close',
            title: 'Input close',
            position: { x: 50, y: 80 },
            width: 400,
            height: 280,
            kind,
            ...(kind === 'note' ? { task: { text: '' } } : {}),
          },
          {
            id: 'input-keep',
            title: 'Input keep',
            position: { x: 500, y: 80 },
            width: 400,
            height: 280,
          },
        ])
        const target = window.locator('.react-flow__node[data-id="input-close"]')
        const inputElement = target.locator(
          kind === 'terminal' ? '.xterm-helper-textarea' : '[data-testid="note-node-textarea"]',
        )
        await target
          .locator(kind === 'terminal' ? '.xterm' : '[data-testid="note-node-textarea"]')
          .click()
        await expect(inputElement).toBeFocused()
        await window.keyboard.type('echo close-input-probe')
        await expect(window.locator('.react-flow__node.selected')).toHaveCount(0)
        const received = await electronApp.evaluateHandle(({ BrowserWindow }) => {
          const inputs: Electron.Input[] = []
          BrowserWindow.getAllWindows()[0].webContents.on('before-input-event', (_event, input) => {
            inputs.push(input)
          })
          return inputs
        })
        await sendAppKey(electronApp, 'w', kind === 'terminal' ? closesFromTerminal : {})
        expect(
          await received.evaluate(inputs => inputs.some(input => input.key.toLowerCase() === 'w')),
        ).toBe(true)
        if (kind === 'note') {
          // What was typed would be gone for good, so the note asks; Enter says yes.
          await expect(window.getByTestId('workspace-node-delete-confirm')).toBeFocused()
          // Whoever meant to delete a word types on, or presses the key again: the note stays.
          await window.keyboard.type('two more words')
          await sendAppKey(electronApp, 'w')
          await expect(window.getByTestId('workspace-node-delete-confirm')).toBeFocused()
          await expect(target).toBeVisible()
          await window.keyboard.press('Enter')
        }
        await expect(target).toHaveCount(0)
        await expect(window.locator('.react-flow__node[data-id="input-keep"]')).toBeVisible()
        await expect(window.locator('.workspace-canvas')).toBeVisible()
      } finally {
        await electronApp.close()
      }
    })
  }

  test('Ctrl+W reaches the program in the focused terminal and closes nothing', async () => {
    test.skip(process.platform === 'darwin', 'Cmd+W closes on macOS, and no program sees it')
    const { electronApp, window } = await launchApp()
    try {
      await clearAndSeedWorkspace(window, [
        {
          id: 'delete-word',
          title: 'Delete word',
          position: { x: 50, y: 80 },
          width: 640,
          height: 360,
        },
      ])
      const terminal = window.locator('.react-flow__node[data-id="delete-word"]')
      await terminal.locator('.xterm').click()
      await expect(terminal.locator('.xterm-helper-textarea')).toBeFocused()
      await window.keyboard.type(
        `node -e "process.stdin.setRawMode(true);console.log('ready'.toUpperCase());process.stdin.on('data',key=>console.log('got-'+key.toString('hex')))"`,
      )
      await window.keyboard.press('Enter')
      await expect(terminal.locator('.xterm')).toContainText('READY')
      await sendAppKey(electronApp, 'w')
      await expect(terminal.locator('.xterm')).toContainText('got-17')
      await expect(terminal).toBeVisible()
      await sendAppKey(electronApp, 'w', closesFromTerminal)
      await expect(terminal).toHaveCount(0)
    } finally {
      await electronApp.close()
    }
  })

  test('close shortcut keeps an empty canvas alive and closes only the selected node', async () => {
    const { electronApp, window } = await launchApp()
    try {
      await clearAndSeedWorkspace(window, [])
      await sendAppKey(electronApp, 'w')
      await expect(window.locator('.workspace-canvas')).toBeVisible()
      await clearAndSeedWorkspace(window, [
        {
          id: 'close-one',
          title: 'Close one',
          position: { x: 50, y: 80 },
          width: 400,
          height: 280,
        },
        { id: 'keep-one', title: 'Keep one', position: { x: 500, y: 80 }, width: 400, height: 280 },
      ])
      const selected = window.locator('.react-flow__node[data-id="close-one"]')
      await clickHeaderDragSurface(selected.locator('.terminal-node__header'))
      await expect(selected).toHaveClass(/selected/)
      await sendAppKey(electronApp, 'w')
      await expect(selected).toHaveCount(0)
      await expect(window.locator('.react-flow__node[data-id="keep-one"]')).toBeVisible()
      await sendAppKey(electronApp, 'w')
      await expect(window.locator('.workspace-canvas')).toBeVisible()
    } finally {
      await electronApp.close()
    }
  })

  test('quit requires a second independent press', async () => {
    test.setTimeout(90_000)
    test.skip(process.platform !== 'darwin', 'Only macOS has a guarded quit shortcut')
    const userDataDir = await mkdtemp(join(tmpdir(), 'opencove-shortcut-quit-'))
    const { electronApp, window } = await launchApp({ userDataDir, cleanupUserDataDir: false })
    let appClosed = false
    electronApp.once('close', () => {
      appClosed = true
    })
    try {
      await clearAndSeedWorkspace(window, [])
      const diagnostics = await electronApp.evaluateHandle(({ app, BrowserWindow }) => {
        const state = { beforeQuit: 0, inputs: [] as Electron.Input[] }
        app.on('before-quit', () => {
          state.beforeQuit += 1
        })
        BrowserWindow.getAllWindows()[0].webContents.on('before-input-event', (_event, input) => {
          if (state.inputs.length < 10) {
            state.inputs.push(input)
          }
        })
        return state
      })
      await sendAppKey(electronApp, 'q')
      expect(await diagnostics.evaluate(state => state.beforeQuit)).toBe(0)
      await expect(window.getByText(/again within|秒内再次/)).toBeVisible()
      await expect(window.locator('.workspace-canvas')).toBeVisible()
      // Existing Worker shutdown allows 37.5s, in addition to renderer persistence flush.
      const closed = electronApp.waitForEvent('close', { timeout: 60_000 })
      await sendAppKey(electronApp, 'q')
      const quitState = await diagnostics.jsonValue()
      await test.info().attach('quit-input-events', {
        body: JSON.stringify(quitState),
        contentType: 'application/json',
      })
      expect(quitState.beforeQuit).toBeGreaterThan(0)
      await closed
    } finally {
      if (!appClosed) {
        await electronApp.close()
      }
      await rm(userDataDir, { recursive: true, force: true })
    }
  })
}
