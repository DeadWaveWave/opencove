import { expect, test, type Locator, type Page } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp, readCanvasViewport } from './workspace-canvas.helpers'

async function expectWheelScrollsBody(window: Page, body: Locator): Promise<void> {
  const before = await body.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2
    const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2
    return {
      x,
      y,
      hit: element.contains(document.elementFromPoint(x, y)),
      overflowY: getComputedStyle(element).overflowY,
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    }
  })
  const message = `wheel must scroll the body: ${JSON.stringify(before)}`
  expect(before.hit, message).toBe(true)
  expect(before.scrollHeight, message).toBeGreaterThan(before.clientHeight)
  expect(before.scrollTop, message).toBe(0)
  const viewport = window.locator('.workspace-canvas .react-flow__viewport')
  const transform = await viewport.evaluate(element => getComputedStyle(element).transform)
  await window.mouse.move(before.x, before.y)
  await window.mouse.wheel(0, 240)
  await expect
    .poll(() => body.evaluate(element => element.scrollTop), { message })
    .toBeGreaterThan(0)
  await expect(viewport).toHaveCSS('transform', transform)
  await window.mouse.wheel(0, -480)
  await expect.poll(() => body.evaluate(element => element.scrollTop), { message }).toBe(0)
  await expect(viewport).toHaveCSS('transform', transform)
}

test.describe('Workspace Canvas - Note Focus', () => {
  test('scrolls overflowing note text with the wheel without moving the canvas in every input mode', async () => {
    const { electronApp, window } = await launchApp()

    try {
      const session = await window.context().newCDPSession(window)
      await session.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-reduced-motion', value: 'no-preference' },
          { name: 'prefers-reduced-transparency', value: 'no-preference' },
        ],
      })
      // The first case uses the defaults (auto / zoom); the remaining cases exercise both wheel
      // policies in each mode. All share one Electron launch and use native wheel input.
      for (const settings of [
        {},
        { canvasInputMode: 'trackpad', canvasWheelBehavior: 'zoom' },
        { canvasInputMode: 'trackpad', canvasWheelBehavior: 'pan' },
        { canvasInputMode: 'mouse', canvasWheelBehavior: 'zoom' },
        { canvasInputMode: 'mouse', canvasWheelBehavior: 'pan' },
        { canvasInputMode: 'auto', canvasWheelBehavior: 'pan' },
      ]) {
        await test.step(JSON.stringify(settings), async () => {
          await clearAndSeedWorkspace(
            window,
            [
              {
                id: 'scrolling-note',
                title: 'Long note',
                position: { x: 60, y: 100 },
                width: 320,
                height: 220,
                kind: 'note',
                task: { text: Array.from({ length: 80 }, (_, i) => `Line ${i + 1}`).join('\n') },
              },
            ],
            { settings: { isPrimarySidebarCollapsed: true, ...settings } },
          )
          const textarea = window.getByTestId('note-node-textarea')
          await expect(textarea).toBeVisible()
          await expect(textarea).toHaveCSS('padding', '4px 8px 8px')
          await expectWheelScrollsBody(window, textarea)
        })
      }
      // Changing accessibility preferences must leave an already-loaded editor scrollable.
      // One CDP call replaces the entire feature list, so always send both preferences.
      await session.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-reduced-motion', value: 'reduce' },
          { name: 'prefers-reduced-transparency', value: 'reduce' },
        ],
      })
      await expect(window.locator('html')).toHaveAttribute('data-cove-transparency', 'reduced')
      await expectWheelScrollsBody(window, window.getByTestId('note-node-textarea'))
    } finally {
      await electronApp.close()
    }
  })

  test('scrolls a generic window body when its unavailable-plugin content overflows', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: 'scrolling-plugin',
            kind: 'plugin',
            title: 'Unavailable plugin',
            task: {
              pluginId: 'missing-scroll-fixture',
              schemaVersion: 1,
              repoPath: '',
              mountId: null,
            },
            position: { x: 60, y: 100 },
            width: 220,
            height: 140,
          },
        ],
        { settings: { language: 'en', isPrimarySidebarCollapsed: true } },
      )
      await expect(window.getByTestId('plugin-node-missing')).toBeVisible()
      await expectWheelScrollsBody(window, window.locator('.cove-canvas-node-window__body'))
    } finally {
      await electronApp.close()
    }
  })

  test('normalizes canvas zoom for clicked note textarea without selecting the note', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await clearAndSeedWorkspace(window, [
        {
          id: 'note-click-focus',
          title: 'note',
          position: { x: 880, y: 420 },
          width: 420,
          height: 280,
          kind: 'note',
          task: {
            text: 'Clicking this note should center the viewport.',
          },
        },
      ])

      const zoomInButton = window.locator('.react-flow__controls-zoomin')
      await expect(zoomInButton).toBeVisible()

      await zoomInButton.click()
      await zoomInButton.click()

      await expect
        .poll(async () => {
          return (await readCanvasViewport(window)).zoom
        })
        .toBeGreaterThan(1.01)

      const noteNode = window.locator('.note-node').first()
      await expect(noteNode).toBeVisible()

      // Keep the interactive minimap overlay from stealing the note click in smaller/offscreen windows.
      const minimapDock = window.locator('.workspace-canvas__minimap-dock')
      await expect(minimapDock).toBeVisible()
      await minimapDock.hover()
      const minimapToggle = window.locator('[data-testid="workspace-minimap-toggle"]')
      await expect(minimapToggle).toBeVisible()
      await minimapToggle.click({ force: true })
      await expect(window.locator('.workspace-canvas__minimap')).toHaveCount(0)

      const textarea = noteNode.locator('[data-testid="note-node-textarea"]')
      await expect(textarea).toBeVisible()
      await textarea.click({ position: { x: 48, y: 48 } })
      await expect(window.locator('.react-flow__node.selected')).toHaveCount(0)
      await expect(window.locator('.workspace-canvas')).toHaveAttribute(
        'data-selected-node-count',
        '0',
      )

      await expect
        .poll(async () => {
          return (await readCanvasViewport(window)).zoom
        })
        .toBeCloseTo(1, 2)

      const readCenterDelta = async (): Promise<{ dx: number; dy: number }> => {
        const canvasBox = await window.locator('.workspace-canvas .react-flow').boundingBox()
        const noteBox = await noteNode.boundingBox()

        if (!canvasBox || !noteBox) {
          return {
            dx: Number.POSITIVE_INFINITY,
            dy: Number.POSITIVE_INFINITY,
          }
        }

        const canvasCenterX = canvasBox.x + canvasBox.width / 2
        const canvasCenterY = canvasBox.y + canvasBox.height / 2
        const noteCenterX = noteBox.x + noteBox.width / 2
        const noteCenterY = noteBox.y + noteBox.height / 2

        return {
          dx: Math.abs(canvasCenterX - noteCenterX),
          dy: Math.abs(canvasCenterY - noteCenterY),
        }
      }

      await expect
        .poll(async () => {
          const delta = await readCenterDelta()
          return delta.dx
        })
        .toBeLessThan(140)

      await expect
        .poll(async () => {
          const delta = await readCenterDelta()
          return delta.dy
        })
        .toBeLessThan(140)
    } finally {
      await electronApp.close()
    }
  })
})
