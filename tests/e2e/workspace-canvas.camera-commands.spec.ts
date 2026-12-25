import { expect, test, type Page } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp, readCanvasViewport } from './workspace-canvas.helpers'

const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'

const note = (id: string, x: number, y: number) => ({
  id,
  title: id,
  position: { x, y },
  width: 460,
  height: 340,
  kind: 'note' as const,
  task: { text: id },
})

/** How far the middle of a window is from the middle of the canvas, in pixels. */
async function offCentre(window: Page, nodeId: string): Promise<number> {
  const canvas = await window.locator('.workspace-canvas .react-flow').boundingBox()
  const node = await window.locator(`.react-flow__node[data-id="${nodeId}"]`).boundingBox()
  if (!canvas || !node) {
    return Number.POSITIVE_INFINITY
  }
  return Math.hypot(
    node.x + node.width / 2 - (canvas.x + canvas.width / 2),
    node.y + node.height / 2 - (canvas.y + canvas.height / 2),
  )
}

test.describe('Workspace Canvas - Camera commands', () => {
  test('fits everything, zooms to a window and steps through the views', async () => {
    const { electronApp, window } = await launchApp()
    try {
      await clearAndSeedWorkspace(window, [
        note('near', 80, 60),
        note('mid', 1500, 100),
        note('far', 3200, 1800),
      ])
      const near = window.locator('.react-flow__node[data-id="near"]')
      await expect(near).toBeVisible()
      const start = await readCanvasViewport(window)
      const zoom = async () => (await readCanvasViewport(window)).zoom

      // Everything, and back with the same keys.
      await window.keyboard.press(`${modifier}+Shift+Digit1`)
      await expect.poll(zoom).toBeLessThan(0.6)
      const fitted = await zoom()
      for (const id of ['near', 'mid', 'far']) {
        await expect(window.locator(`.react-flow__node[data-id="${id}"]`)).toBeInViewport({
          // Not 1: the ratio of a scaled window that is wholly in view rounds to just below it.
          ratio: 0.999,
        })
      }
      await window.waitForTimeout(400)
      await window.keyboard.press(`${modifier}+Shift+Digit1`)
      await expect.poll(zoom).toBeCloseTo(start.zoom, 2)
      await window.waitForTimeout(400)

      // A double-click on a header, beside its title, brings that window to the middle.
      const header = near.locator('[data-cove-part="window-header"]')
      const title = (await near.getByTestId('note-node-title-display').boundingBox())!
      const trailing = (await header.locator('.cove-window-header__trailing').boundingBox())!
      await window.mouse.dblclick(
        (title.x + title.width + trailing.x) / 2,
        title.y + title.height / 2,
      )
      await expect.poll(async () => await offCentre(window, 'near')).toBeLessThan(3)
      await expect(window.locator('.react-flow__node')).toHaveCount(3)
      await expect(near.getByTestId('note-node-title-input')).toHaveCount(0)
      await window.waitForTimeout(400)

      // The focused window, from inside its text.
      await window.locator('.workspace-canvas').press(`${modifier}+Shift+Digit1`)
      await expect.poll(zoom).toBeCloseTo(fitted, 2)
      await window.waitForTimeout(400)
      await window.keyboard.press(`${modifier}+Shift+Comma`)
      await expect.poll(async () => await offCentre(window, 'near')).toBeLessThan(3)
      await window.keyboard.press(`${modifier}+Shift+Period`)
      await expect.poll(zoom).toBeCloseTo(fitted, 2)
    } finally {
      await electronApp.close()
    }
  })

  test('runs from the command center', async () => {
    const { electronApp, window } = await launchApp()
    try {
      await clearAndSeedWorkspace(window, [note('near', 80, 60), note('far', 3200, 1800)])
      await window.getByTestId('app-header-command-center').click()
      await window.getByTestId('command-center-input').fill('zoom')
      await window.getByTestId('command-center-item-command:zoom-to-fit').click()
      await expect(window.getByTestId('command-center')).toHaveCount(0)
      await expect.poll(async () => (await readCanvasViewport(window)).zoom).toBeLessThan(0.6)
    } finally {
      await electronApp.close()
    }
  })
})
