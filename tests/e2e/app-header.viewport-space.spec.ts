import { expect, test } from '@playwright/test'
import {
  launchApp,
  readCanvasViewport,
  seedWorkspaceState,
  testWorkspacePath,
} from './workspace-canvas.helpers'

const workspaceId = 'workspace-viewport-space'

function note(id: string, x: number) {
  return {
    id,
    title: id,
    position: { x, y: 200 },
    width: 320,
    height: 220,
    kind: 'note' as const,
    task: { text: id },
  }
}

test('the command entry names the Space the canvas is showing', async () => {
  const { electronApp, window } = await launchApp()
  try {
    await seedWorkspaceState(window, {
      activeWorkspaceId: workspaceId,
      workspaces: [
        {
          id: workspaceId,
          name: 'OpenCove',
          path: testWorkspacePath,
          nodes: [note('alpha-note', 200), note('beta-note', 4200)],
          spaces: [
            {
              id: 'space-alpha',
              name: 'Alpha',
              directoryPath: testWorkspacePath,
              nodeIds: ['alpha-note'],
              rect: { x: 0, y: 0, width: 900, height: 700 },
            },
            {
              id: 'space-beta',
              name: 'Beta',
              directoryPath: testWorkspacePath,
              nodeIds: ['beta-note'],
              rect: { x: 4000, y: 0, width: 900, height: 700 },
            },
          ],
          activeSpaceId: 'space-alpha',
        },
      ],
    })
    const entry = window.getByTestId('app-header-command-center')
    const space = window.getByTestId('app-header-active-space')
    await expect(entry).toContainText('OpenCove')
    await expect(space).toHaveText('Alpha')

    await window.getByTestId(`workspace-space-item-${workspaceId}-space-beta`).click()
    await expect(space).toHaveText('Beta')
  } finally {
    await electronApp.close()
  }
})

// #821 item 1: the camera fits all Spaces for the All pill, which writes no Space and flies from the
// canvas (the sidebar's project canvas entry is not rendered since #511, so the shell request has no
// button here; its unit row is in useAppShellWorkspaceActions.spec). The Space item flies once and
// the pill flies back out; both end with the camera on what they name.
test('the All pill fits all Spaces after a Space was shown', async () => {
  const { electronApp, window } = await launchApp()
  try {
    await seedWorkspaceState(window, {
      activeWorkspaceId: workspaceId,
      workspaces: [
        {
          id: workspaceId,
          name: 'OpenCove',
          path: testWorkspacePath,
          nodes: [note('alpha-note', 200), note('beta-note', 4200)],
          spaces: [
            {
              id: 'space-alpha',
              name: 'Alpha',
              directoryPath: testWorkspacePath,
              nodeIds: ['alpha-note'],
              rect: { x: 0, y: 0, width: 900, height: 700 },
            },
            {
              id: 'space-beta',
              name: 'Beta',
              directoryPath: testWorkspacePath,
              nodeIds: ['beta-note'],
              rect: { x: 4000, y: 0, width: 900, height: 700 },
            },
          ],
          activeSpaceId: 'space-alpha',
        },
      ],
    })
    const pane = window.locator('.workspace-canvas .react-flow__pane')
    await expect(pane).toBeVisible()
    const box = await pane.boundingBox()
    if (!box) {
      throw new Error('the canvas pane has no box')
    }

    // The two windows, one in each Space, in flow coordinates: both are on screen once the camera
    // fits all Spaces, and the Beta one is off screen while Beta is shown alone.
    const worldLeft = 200
    const worldRight = 4200
    const showsBoth = async (): Promise<boolean> => {
      const camera = await readCanvasViewport(window)
      return (
        camera.x + worldLeft * camera.zoom >= -2 &&
        camera.x + worldRight * camera.zoom <= box.width + 2
      )
    }

    await window.getByTestId(`workspace-space-item-${workspaceId}-space-beta`).click()
    await expect(window.getByTestId('app-header-active-space')).toHaveText('Beta')
    await expect.poll(showsBoth).toBe(false)

    await window.getByTestId('workspace-space-switch-all').click()
    await expect(window.getByTestId('app-header-active-space')).toHaveCount(0)
    await expect.poll(showsBoth).toBe(true)
  } finally {
    await electronApp.close()
  }
})
