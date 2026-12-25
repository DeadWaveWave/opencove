import { attachFailureFrame } from './diagnostics'
import { expect, test } from '@playwright/test'
import { launchApp } from './workspace-canvas.helpers'
import {
  attachIdentityFrame,
  centerIdentityCanvas,
  createIdentityFixture,
  seedIdentityFixture,
} from './workspace-canvas.color-identity.helpers'
import { expectSpaceNames } from './workspace-canvas.space-captions.helpers'
import { wheelToZoom } from './workspace-canvas.zoom.helpers'

test('a Space is named by its caption, and from far away by its card, at one size on screen', async ({
  browserName,
}, testInfo) => {
  void browserName
  const fixture = await createIdentityFixture()
  const { electronApp, window: page } = await launchApp({
    env: { OPENCOVE_TEST_WORKSPACE: fixture.repo },
  })
  try {
    await (
      await electronApp.browserWindow(page)
    ).evaluate(window => window.setContentSize(1800, 1200))
    await seedIdentityFixture(page, fixture)
    // The same zoom shows captions or cards depending on which side we came from.
    for (const [zoom, shown] of [
      [1, 'captions'],
      [0.21, 'captions'],
      [0.18, 'cards'],
      [0.21, 'cards'],
      [0.3, 'captions'],
      [0.18, 'cards'],
    ] as const) {
      await wheelToZoom(page, zoom)
      await expectSpaceNames(page, shown)
    }
    const restore = await centerIdentityCanvas(page)
    await attachIdentityFrame(page, testInfo, 'far-space-cards')

    // The card opens its Space and takes the keyboard; the caption's actions are not reachable.
    const open = page.getByTestId('canvas-space-card-open-pixel-build-space')
    await open.focus()
    await expect(open).toBeFocused()
    await expect(page.getByTestId('workspace-space-files-pixel-build-space')).toBeHidden()
    await expect(page.getByTestId('workspace-space-menu-pixel-build-space')).toBeHidden()

    // The card is the Space under the pointer: its menu is the Space's, and dragging moves it.
    const card = page.getByTestId('canvas-space-card-pixel-build-space')
    await card.click({ button: 'right', position: { x: 60, y: 60 } })
    await expect(page.getByTestId('workspace-space-action-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('workspace-space-action-menu')).toHaveCount(0)
    await restore()

    await open.press('Enter')
    await expect
      .poll(() => page.locator('.workspace-canvas').getAttribute('data-cove-window-lod'))
      .not.toBe('space')
    await expectSpaceNames(page, 'captions')
  } catch (error) {
    await attachFailureFrame(page, test.info())
    throw error
  } finally {
    await electronApp.close()
    await fixture.cleanup()
  }
})
