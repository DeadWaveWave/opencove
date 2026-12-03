import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  clearAndSeedWorkspace,
  launchApp,
  removePathWithRetry,
  testWorkspacePath,
} from './workspace-canvas.helpers'

// A harmless program (this test's own Node) writes a marker file: one argv element per argument,
// no shell, and only a target the user added in Settings is offered and run.
test('adds an Open in target in Settings, then runs it from the Space menu', async () => {
  const spaceDirectory = path.join(testWorkspacePath, 'artifacts', 'e2e', 'open-in', randomUUID())
  const markerPath = path.join(spaceDirectory, 'opened.marker')
  await mkdir(spaceDirectory, { recursive: true })

  const { electronApp, window } = await launchApp()
  try {
    await clearAndSeedWorkspace(window, [], {
      settings: { language: 'en' },
      spaces: [
        {
          id: 'space-open-in',
          name: 'Open in space',
          directoryPath: spaceDirectory,
          nodeIds: [],
          rect: { x: 180, y: 140, width: 620, height: 420 },
        },
      ],
      activeSpaceId: 'space-open-in',
    })

    const openSpaceMenu = async () => {
      await window.locator('[data-testid="workspace-space-switch-space-open-in"]').click()
      await window.locator('[data-testid="workspace-space-menu-space-open-in"]').click()
      await expect(window.locator('[data-testid="workspace-space-action-menu"]')).toBeVisible()
      await window.locator('[data-testid="workspace-space-action-open"]').hover()
      await expect(window.locator('[data-testid="workspace-space-action-open-menu"]')).toBeVisible()
    }
    const customEntries = window.locator(
      '[data-testid="workspace-space-action-open-menu"] [data-testid^="workspace-space-action-open-custom:"]',
    )

    await window.getByTestId('app-header-settings').click()
    await window.getByTestId('settings-section-nav-open-in').click()
    await window.getByTestId('settings-open-in-add').click()
    await window.locator('#settings-open-in-name').fill('Marker')
    await window.locator('#settings-open-in-program').fill(process.execPath)
    await window
      .locator('#settings-open-in-args')
      .fill(
        [
          '-e',
          "require('node:fs').writeFileSync(process.argv[1], 'opened')",
          '{path}/opened.marker',
        ].join('\n'),
      )
    await window.getByRole('button', { name: 'Save' }).click()
    await expect(window.getByTestId('settings-open-in-list')).toContainText('Marker')

    // The Space menu offers it only while it is on.
    const toggle = window.locator('[data-testid^="settings-open-in-enabled-"]')
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await window.getByTestId('settings-panel-close').click()
    await openSpaceMenu()
    await expect(customEntries).toHaveCount(0)
    await window.keyboard.press('Escape')

    await window.getByTestId('app-header-settings').click()
    await window.getByTestId('settings-section-nav-open-in').click()
    await window.locator('[data-testid^="settings-open-in-enabled-"]').click()
    await window.getByTestId('settings-panel-close').click()

    await openSpaceMenu()
    await expect(customEntries).toHaveCount(1)
    await expect(customEntries.first()).toContainText('Marker')
    await customEntries.first().click()

    await expect
      .poll(async () => await readFile(markerPath, 'utf8').catch(() => null))
      .toBe('opened')
  } finally {
    await electronApp.close()
    await removePathWithRetry(spaceDirectory)
  }
})
