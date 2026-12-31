import { expect, test } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp } from './workspace-canvas.helpers'

test.describe('Workspace Canvas - Website Window full screen', () => {
  // The frame is a canvas position, so the header and an open sidebar must not count twice.
  test('covers exactly the canvas, with the sidebar open and collapsed', async () => {
    const { electronApp, window } = await launchApp()
    try {
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: 'website-fullscreen',
            title: 'website-fullscreen',
            position: { x: 160, y: 120 },
            width: 480,
            height: 360,
            kind: 'website',
            // No page: the frame of the window is what counts here.
            task: { url: '', pinned: false, sessionMode: 'shared', profileId: null },
          },
        ],
        { settings: { isPrimarySidebarCollapsed: false, websiteWindowPolicy: { enabled: true } } },
      )
      const website = window.locator('.website-node')
      const canvas = window.locator('.workspace-main')
      const sidebar = window.locator('.workspace-sidebar')
      const distance = async () => {
        const [page, area] = await Promise.all([website.boundingBox(), canvas.boundingBox()])
        if (!page || !area) {
          return Number.POSITIVE_INFINITY
        }
        return Math.max(
          Math.abs(page.x - area.x),
          Math.abs(page.y - area.y),
          Math.abs(page.width - area.width),
          Math.abs(page.height - area.height),
        )
      }

      for (const open of [true, false]) {
        await test.step(open ? 'sidebar open' : 'sidebar collapsed', async () => {
          if (!open) {
            await window.getByTestId('app-header-sidebar-toggle').click()
          }
          const width = expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0)
          await (open ? width.toBeGreaterThan(100) : width.toBeLessThanOrEqual(1))

          const fullscreen = website.getByRole('button', { name: /full ?screen/i })
          await fullscreen.click()
          // Positions are whole numbers, and a window has a border of one pixel.
          await expect.poll(distance).toBeLessThanOrEqual(2)
          await window.keyboard.press('Escape')
          await expect.poll(distance).toBeGreaterThan(100)
        })
      }
    } finally {
      await electronApp.close()
    }
  })
})
