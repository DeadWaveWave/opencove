import { expect, test } from '@playwright/test'
import { launchApp, testWorkspacePath } from './workspace-canvas.helpers'
import { addProjectButton, answerFolderDialog } from './add-project.helpers'

test('goes from the first-run screen to an empty canvas and its first window', async () => {
  const { electronApp, window } = await launchApp()
  try {
    const seeded = await window.evaluate(
      async () =>
        await window.opencoveApi.persistence.writeWorkspaceStateRaw({
          raw: JSON.stringify({
            formatVersion: 1,
            activeWorkspaceId: null,
            workspaces: [],
            settings: {},
          }),
        }),
    )
    expect(seeded.ok).toBe(true)
    await window.reload({ waitUntil: 'domcontentloaded' })

    const firstRun = window.getByTestId('first-run')
    const sidebar = window.locator('.workspace-sidebar')
    await expect(firstRun).toBeVisible()
    await expect(sidebar).toHaveCount(0)
    const settings = window.locator('.app-header').getByTestId('app-header-settings')
    await expect(settings).toBeVisible()
    // It is all the header holds here, and still sits at its end, clear of the window's controls.
    expect(
      await settings.evaluate(button => button.getBoundingClientRect().left / window.innerWidth),
    ).toBeGreaterThan(0.5)
    await expect(window.locator('.cove-scene canvas:not([hidden])')).toHaveCount(1)

    // With no sidebar beside it, the settings page takes the whole width.
    await settings.click()
    const settingsPage = window.locator('.settings-page')
    await expect(settingsPage).toBeVisible()
    expect((await settingsPage.boundingBox())?.x).toBe(0)
    await window.getByTestId('settings-page-canvas').click()
    await expect(settingsPage).toHaveCount(0)

    // There is no sidebar to toggle yet, and the choice for later must not change.
    await window.keyboard.press(process.platform === 'darwin' ? 'Meta+B' : 'Control+B')

    // The first project is a folder to pick; the form is there for who picks none.
    const form = window.getByTestId('workspace-project-create-window')
    await addProjectButton(window).click()
    await expect(form).toBeVisible()
    await window.getByTestId('workspace-project-create-cancel').click()
    await expect(form).toHaveCount(0)
    await answerFolderDialog(electronApp, testWorkspacePath)
    await addProjectButton(window).click()
    await expect(firstRun).toHaveCount(0)
    await expect(form).toHaveCount(0)
    await expect(sidebar).toBeVisible()

    const emptyCanvas = window.getByTestId('workspace-empty-canvas')
    await expect(emptyCanvas).toBeVisible()
    await expect(window.locator('.workspace-canvas')).toBeFocused()
    const note = window.getByTestId('workspace-empty-canvas-new-note')
    await note.click({ button: 'right' })
    await expect(window.locator('.workspace-context-menu').first()).toBeVisible()
    await window.keyboard.press('Escape')
    await note.click()
    await expect(window.locator('.note-node')).toHaveCount(1)
    await expect(emptyCanvas).toHaveCount(0)
  } finally {
    await electronApp.close()
  }
})
