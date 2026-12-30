import { expect, type Locator, type Page } from '@playwright/test'
import {
  clickCreateSpaceFromSelectionContextMenu,
  clickHeaderDragSurface,
  dragHeaderDragSurfaceTo,
} from './workspace-canvas.helpers'
import { seedWorkspaceViewport } from './workspace-canvas.viewState'

async function readTerminal(page: Page) {
  return await page.evaluate(async () => {
    const state = JSON.parse(
      (await window.opencoveApi.persistence.readWorkspaceStateRaw()) ?? '{}',
    ) as {
      activeWorkspaceId?: string
      workspaces?: Array<{
        id: string
        nodes: Array<{
          id: string
          kind: string
          position: { x: number; y: number }
          executionDirectory?: string | null
          expectedDirectory?: string | null
        }>
        spaces: Array<{ directoryPath: string; nodeIds: string[] }>
      }>
    }
    const project = state.workspaces?.find(item => item.id === state.activeWorkspaceId)
    const node = project?.nodes.find(item => item.kind === 'terminal')
    if (!project || !node) {
      throw new Error('The project has no terminal')
    }
    const space = project.spaces.find(item => item.nodeIds.includes(node.id))
    return {
      projectId: project.id,
      nodeId: node.id,
      position: node.position,
      directories: {
        runsIn: node.executionDirectory ?? null,
        expectedIn: node.expectedDirectory ?? null,
        space: space?.directoryPath ?? null,
      },
    }
  })
}

/** A point of the empty root canvas, far enough from the edges for a drag not to pan it. */
async function findRootCanvasPoint(pane: Locator): Promise<{ x: number; y: number }> {
  const point = await pane.evaluate(element => {
    const rect = element.getBoundingClientRect()
    for (let y = 80; y < rect.height - 80; y += 12) {
      for (let x = 80; x < rect.width - 80; x += 12) {
        if (document.elementFromPoint(rect.left + x, rect.top + y) === element) {
          return { x, y }
        }
      }
    }
    return null
  })
  if (!point) {
    throw new Error('No empty root canvas point is in view')
  }
  return point
}

/**
 * #981: the root canvas of a project without a local folder is the project's default location. A
 * terminal that started there is wrapped in a Space of that location and dragged out again, and is
 * at no point said to run in another directory.
 */
export async function verifyRemoteRootCanvasDirectory(options: {
  window: Page
  rootPath: string
}): Promise<void> {
  const { window: page, rootPath } = options
  const { projectId, nodeId, directories } = await readTerminal(page)
  expect(directories).toMatchObject({ runsIn: rootPath, space: null })
  const pane = page.locator('.workspace-canvas .react-flow__pane')
  const terminal = page.locator(`.react-flow__node[data-id="${nodeId}"] .terminal-node`)
  const header = terminal.locator('.terminal-node__header')
  const showTerminal = async () => {
    const { position } = await readTerminal(page)
    const zoom = 0.6
    await seedWorkspaceViewport(
      page,
      projectId,
      { x: 480 - position.x * zoom, y: 240 - position.y * zoom, zoom },
      { isMinimapVisible: false },
    )
    await expect(terminal.locator('.xterm')).toBeVisible()
  }
  const readDirectories = async () => (await readTerminal(page)).directories

  await showTerminal()
  await clickHeaderDragSurface(header)
  await clickCreateSpaceFromSelectionContextMenu(page, terminal)
  await expect
    .poll(readDirectories)
    .toEqual({ runsIn: rootPath, expectedIn: rootPath, space: rootPath })

  await showTerminal()
  await dragHeaderDragSurfaceTo(page, header, pane, {
    targetPosition: await findRootCanvasPoint(pane),
    steps: 18,
  })
  await expect
    .poll(readDirectories)
    .toEqual({ runsIn: rootPath, expectedIn: rootPath, space: null })
  await expect(page.getByTestId('space-worktree-mismatch-drop-warning')).toHaveCount(0)
  await expect(terminal.locator('.terminal-node__badge--warning')).toHaveCount(0)
}
