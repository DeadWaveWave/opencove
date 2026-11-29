import { expect, test, type Page } from '@playwright/test'
import {
  launchApp,
  readCanvasViewport,
  readWorkspaceViewState,
  seedWorkspaceState,
  testWorkspacePath,
} from './workspace-canvas.helpers'
import { dragMouse } from './workspace-canvas.gestures'
import { seedWorkspaceViewports } from './workspace-canvas.viewState'

type Camera = { x: number; y: number; zoom: number }

const CAMERA_A: Camera = { x: 120, y: 80, zoom: 1 }
const CAMERA_B: Camera = { x: -200, y: -100, zoom: 0.8 }

async function expectCamera(window: Page, expected: Camera): Promise<void> {
  await expect
    .poll(async () => {
      const current = await readCanvasViewport(window)
      return {
        x: Math.abs(current.x - expected.x) <= 1.5,
        y: Math.abs(current.y - expected.y) <= 1.5,
        zoom: Math.abs(current.zoom - expected.zoom) <= 0.005,
      }
    })
    .toEqual({ x: true, y: true, zoom: true })
}

function node(
  id: string,
): Parameters<typeof seedWorkspaceState>[1]['workspaces'][number]['nodes'][number] {
  return { id, title: id, position: { x: 700, y: 500 }, width: 460, height: 300 }
}

// S8 (#647): each workspace keeps its own camera across switches. A camera shown for A is
// written to A and never to B, also when the switch comes before the camera has settled.
test('each workspace keeps its camera across switches, also right after a pan', async ({
  browserName: _browserName,
}, testInfo) => {
  const { electronApp, window } = await launchApp()

  try {
    await seedWorkspaceState(window, {
      activeWorkspaceId: 'workspace-a',
      workspaces: [
        {
          id: 'workspace-a',
          name: 'workspace-a',
          path: testWorkspacePath,
          nodes: [node('node-a')],
        },
        {
          id: 'workspace-b',
          name: 'workspace-b',
          path: testWorkspacePath,
          nodes: [node('node-b')],
        },
      ],
      settings: { standardWindowSizeBucket: 'regular' },
    })
    await seedWorkspaceViewports(window, 'workspace-a', {
      'workspace-a': CAMERA_A,
      'workspace-b': CAMERA_B,
    })

    const pane = window.locator('.workspace-canvas .react-flow__pane')
    const itemA = window.getByTestId('workspace-item-workspace-a')
    const itemB = window.getByTestId('workspace-item-workspace-b')
    await expect(pane).toBeVisible()
    await expectCamera(window, CAMERA_A)

    // A to B shows B's camera, and back shows A's.
    await itemB.click()
    await expectCamera(window, CAMERA_B)
    await itemA.click()
    await expectCamera(window, CAMERA_A)

    // A mouse pan in A, then the switch with no wait, and back.
    const paneBox = await pane.boundingBox()
    if (!paneBox) {
      throw new Error('workspace pane bounding box unavailable')
    }
    await dragMouse(window, {
      start: { x: paneBox.x + 380, y: paneBox.y + 250 },
      end: { x: paneBox.x + 240, y: paneBox.y + 170 },
    })
    await itemB.click()
    await expectCamera(window, CAMERA_B)
    await itemA.click()
    const mousePanned: Camera = { x: CAMERA_A.x - 140, y: CAMERA_A.y - 80, zoom: 1 }
    await expectCamera(window, mousePanned)
    await expect
      .poll(async () => (await readWorkspaceViewState(window, 'workspace-a'))?.viewport)
      .toEqual({
        x: expect.closeTo(mousePanned.x, 0),
        y: expect.closeTo(mousePanned.y, 0),
        zoom: 1,
      })
    expect((await readWorkspaceViewState(window, 'workspace-b'))?.viewport).toEqual(CAMERA_B)

    // A trackpad pan in A, then the switch inside the same task as its last event: the settle
    // window (220 ms) has not passed, so A's camera is still pending when B is shown.
    await window.evaluate(async () => {
      const paneElement = document.querySelector('.workspace-canvas .react-flow__pane')!
      for (let index = 0; index < 20; index += 1) {
        await new Promise<void>(resolve =>
          requestAnimationFrame(() => {
            paneElement.dispatchEvent(
              new WheelEvent('wheel', {
                deltaX: 6.5,
                deltaY: 9.25,
                deltaMode: 0,
                bubbles: true,
                cancelable: true,
              }),
            )
            resolve()
          }),
        )
      }
      document.querySelector<HTMLElement>('[data-testid="workspace-item-workspace-b"]')!.click()
    })
    await expectCamera(window, CAMERA_B)
    await itemA.click()
    await expect
      .poll(async () => (await readCanvasViewport(window)).x)
      .toBeLessThan(mousePanned.x - 20)
    const trackpadPanned = await readCanvasViewport(window)
    await testInfo.attach('cameras', {
      body: JSON.stringify({ mousePanned, trackpadPanned }, null, 2),
      contentType: 'application/json',
    })
    await expect
      .poll(async () => (await readWorkspaceViewState(window, 'workspace-a'))?.viewport)
      .toEqual({
        x: expect.closeTo(trackpadPanned.x, 0),
        y: expect.closeTo(trackpadPanned.y, 0),
        zoom: 1,
      })
    expect((await readWorkspaceViewState(window, 'workspace-b'))?.viewport).toEqual(CAMERA_B)
  } finally {
    await electronApp.close()
  }
})
