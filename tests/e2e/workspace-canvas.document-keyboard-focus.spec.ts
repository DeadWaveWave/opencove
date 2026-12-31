import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  clearAndSeedWorkspace,
  launchApp,
  removePathWithRetry,
  testWorkspacePath,
} from './workspace-canvas.helpers'

// The editor types through an EditContext, which the canvas does not see as a text field by itself,
// and has a second text field for its own use. Every key must reach the document all the same.
test('a document takes every key after a click and after a keyboard move', async () => {
  const directory = path.join(testWorkspacePath, 'artifacts', 'e2e', 'document-focus', randomUUID())
  const filePath = path.join(directory, 'notes.txt')
  await mkdir(directory, { recursive: true })
  await writeFile(filePath, 'first line')
  const { electronApp, window } = await launchApp()
  try {
    await clearAndSeedWorkspace(
      window,
      [
        {
          id: 'left-note',
          title: 'left-note',
          position: { x: 60, y: 100 },
          width: 320,
          height: 260,
          kind: 'note',
          task: { text: 'left' },
        },
        {
          id: 'right-document',
          title: 'notes.txt',
          position: { x: 440, y: 100 },
          width: 460,
          height: 260,
          kind: 'document',
          task: { uri: pathToFileURL(filePath).href },
        },
      ],
      { settings: { language: 'en' } },
    )
    const note = window.getByTestId('note-node-textarea')
    const editor = window.locator('.document-node .monaco-editor')
    await expect(editor.locator('.view-line')).toHaveText('first line')
    const move = (direction: 'Left' | 'Right') =>
      window.keyboard.press(
        `${process.platform === 'darwin' ? 'Meta' : 'Control'}+Alt+Arrow${direction}`,
      )

    const saved = () => readFile(filePath, 'utf8')

    // Space would otherwise pan the canvas.
    await editor.locator('.view-line').click()
    await window.keyboard.press('End')
    await window.keyboard.type(' and two words')
    await expect.poll(saved).toBe('first line and two words')

    // The same after a move by keyboard, which has to find the field that writes to the document.
    await note.click()
    await expect(note).toBeFocused()
    await move('Right')
    await expect(editor.locator('.native-edit-context, textarea.inputarea')).toBeFocused()
    await window.keyboard.press('End')
    await window.keyboard.press('Backspace')
    await window.keyboard.type(' ')
    await expect.poll(saved).toBe('first line and two word ')
    await expect(window.getByRole('dialog')).toHaveCount(0)

    await move('Left')
    await expect(note).toBeFocused()
  } finally {
    await electronApp.close()
    await removePathWithRetry(directory)
  }
})
