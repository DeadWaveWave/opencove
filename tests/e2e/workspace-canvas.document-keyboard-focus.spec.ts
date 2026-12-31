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

test('a markdown preview scrolls and selects by keyboard and leaves the canvas alone', async () => {
  const directory = path.join(testWorkspacePath, 'artifacts', 'e2e', 'document-focus', randomUUID())
  const filePath = path.join(directory, 'plan.md')
  await mkdir(directory, { recursive: true })
  await writeFile(
    filePath,
    `# Plan\n\n${Array.from({ length: 80 }, (_, index) => `Paragraph ${index}`).join('\n\n')}\n`,
  )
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
          title: 'plan.md',
          position: { x: 440, y: 100 },
          width: 460,
          height: 260,
          kind: 'document',
          task: { uri: pathToFileURL(filePath).href },
        },
      ],
      { settings: { language: 'en' } },
    )
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
    const note = window.getByTestId('note-node-textarea')
    const preview = window.getByRole('region', { name: 'Document preview' })
    const nodes = window.locator('.react-flow__node')
    const documentNode = window.locator('.react-flow__node[data-id="right-document"]')
    const scrollTop = () => preview.evaluate(element => element.scrollTop)
    const transform = () =>
      documentNode.evaluate(element => (element as HTMLElement).style.transform)
    await expect(preview.getByRole('heading', { name: 'Plan' })).toBeVisible()
    const initialTransform = await transform()

    const expectKeysToScroll = async () => {
      await expect(preview).toBeFocused()
      await window.keyboard.press('Home')
      await expect.poll(scrollTop).toBe(0)
      for (const key of ['ArrowDown', 'PageDown', 'Space', 'End']) {
        const before = await scrollTop()
        // eslint-disable-next-line no-await-in-loop
        await window.keyboard.press(key)
        // eslint-disable-next-line no-await-in-loop
        await expect.poll(scrollTop, { message: key }).toBeGreaterThan(before)
        // Smooth scrolling has to end before the next key is measured.
        // eslint-disable-next-line no-await-in-loop
        await expect
          .poll(async () => {
            const first = await scrollTop()
            await window.waitForTimeout(100)
            return (await scrollTop()) - first
          })
          .toBe(0)
      }
      expect(await transform()).toBe(initialTransform)
    }

    await preview.getByText('Paragraph 1', { exact: true }).click()
    await expectKeysToScroll()

    await window.keyboard.press(`${modifier}+A`)
    const selected = await window.evaluate(() => document.getSelection()?.toString() ?? '')
    expect(selected).toContain('Paragraph 0')
    expect(selected).toContain('Paragraph 79')
    expect(selected).not.toContain('plan.md')
    await expect(nodes).toHaveCount(2)

    await note.click()
    await expect(note).toBeFocused()
    await window.keyboard.press(`${modifier}+Alt+ArrowRight`)
    await expectKeysToScroll()
    await expect(nodes).toHaveCount(2)
  } finally {
    await electronApp.close()
    await removePathWithRetry(directory)
  }
})
