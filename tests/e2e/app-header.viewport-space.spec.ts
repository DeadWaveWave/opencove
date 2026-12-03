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

// #821 item 1: the camera fits all Spaces for the sidebar's project canvas button, as a request
// the shell sends next to the write of the active Space. The Space item flies once and the
// button flies back out; both end with the camera on what they name.
test('the project canvas button fits all Spaces after a Space was shown', async () => {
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

    // The union of both Spaces, in flow coordinates.
    const worldLeft = 0
    const worldRight = 4900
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

    await window.getByTestId(`workspace-space-root-${workspaceId}`).click()
    await expect(window.getByTestId('app-header-active-space')).toHaveCount(0)
    await expect.poll(showsBoth).toBe(true)
  } finally {
    await electronApp.close()
  }
})
