import { expect, test, type Page } from '@playwright/test'
import {
  clearAndSeedWorkspace,
  clickHeaderDragSurface,
  launchApp,
  readCanvasViewport,
} from './workspace-canvas.helpers'

const NOTES = [
  { id: 'hud-near', title: 'Near note', position: { x: 200, y: 160 } },
  { id: 'hud-second', title: 'Second note', position: { x: 760, y: 420 } },
  { id: 'hud-far', title: 'Far note', position: { x: 2600, y: 1800 } },
].map(note => ({
  ...note,
  kind: 'note' as const,
  width: 320,
  height: 220,
  task: { text: note.title },
}))

async function seed(window: Page): Promise<void> {
  await clearAndSeedWorkspace(window, NOTES, { settings: { language: 'en' } })
}

const zoomOf = async (window: Page): Promise<number> => (await readCanvasViewport(window)).zoom

test('the navigator shows the zoom, and a click on it returns to 100%', async () => {
  const { electronApp, window } = await launchApp()
  try {
    await seed(window)
    const zoom = window.getByTestId('workspace-canvas-hud-zoom')
    await window.locator('.react-flow__controls-fitview').click()
    await expect.poll(async () => await zoomOf(window)).toBeLessThan(0.9)
    await expect
      .poll(async () => await zoom.textContent())
      .toBe(`${Math.round((await zoomOf(window)) * 100)}%`)

    await zoom.click()
    await expect.poll(async () => await zoomOf(window)).toBeCloseTo(1, 2)
    await expect(zoom).toHaveText('100%')
  } finally {
    await electronApp.close()
  }
})

test('floating canvas controls never cover each other in a small window', async () => {
  const { electronApp, window } = await launchApp()
  try {
    await seed(window)
    const headers = window.locator('.note-node__header')
    await clickHeaderDragSurface(headers.nth(0))
    await window.keyboard.down('Shift')
    await clickHeaderDragSurface(headers.nth(1))
    await window.keyboard.up('Shift')
    await expect(window.getByTestId('workspace-selection-bar')).toBeVisible()
    for (const size of [
      { width: 800, height: 600 },
      { width: 720, height: 600 },
    ]) {
      // eslint-disable-next-line no-await-in-loop -- one window, one size at a time
      await electronApp.evaluate(({ BrowserWindow }, next) => {
        const target = BrowserWindow.getAllWindows()[0]
        target?.setMinimumSize(320, 320)
        target?.setContentSize(next.width, next.height)
      }, size)
      // eslint-disable-next-line no-await-in-loop -- one window, one size at a time
      await expect
        .poll(
          async () =>
            await window.evaluate(() => {
              const canvas = document.querySelector('.workspace-canvas')!.getBoundingClientRect()
              const slabs = [...document.querySelectorAll('.workspace-canvas-slab')].map(slab =>
                slab.getBoundingClientRect(),
              )
              const inside = slabs.every(
                rect => rect.left >= canvas.left && rect.right <= canvas.right,
              )
              const apart = slabs.every((rect, index) =>
                slabs
                  .slice(index + 1)
                  .every(
                    other =>
                      rect.right <= other.left ||
                      other.right <= rect.left ||
                      rect.bottom <= other.top ||
                      other.bottom <= rect.top,
                  ),
              )
              return inside && apart
            }),
        )
        .toBe(true)
    }
  } finally {
    await electronApp.close()
  }
})
