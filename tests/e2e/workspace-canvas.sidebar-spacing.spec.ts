import { expect, test, type Locator } from '@playwright/test'
import { launchApp, seedWorkspaceState, testWorkspacePath } from './workspace-canvas.helpers'
import { createRailAgent } from './sidebar-test-fixtures'

async function rect(locator: Locator) {
  const value = await locator.boundingBox()
  if (!value) {
    throw new Error('Sidebar geometry target is not visible')
  }
  return value
}

test.describe('Workspace Canvas - Sidebar Row Geometry', () => {
  test('preserves project and navigation geometry after hiding and reopening the sidebar', async () => {
    const { electronApp, window } = await launchApp()
    const workspaceId = 'workspace-sidebar-spacing'
    const spaceId = 'space-sidebar-spacing'
    const agentId = 'agent-sidebar-spacing'

    try {
      await seedWorkspaceState(window, {
        activeWorkspaceId: workspaceId,
        workspaces: [
          {
            id: workspaceId,
            name: 'Sidebar spacing',
            path: testWorkspacePath,
            nodes: [
              createRailAgent(
                agentId,
                'Sidebar spacing agent',
                0,
                'Measure sidebar spacing',
                '2026-03-29T10:00:00.000Z',
              ),
            ],
            spaces: [
              {
                id: spaceId,
                name: 'Spacing',
                directoryPath: testWorkspacePath,
                labelColor: 'blue',
                nodeIds: [agentId],
              },
            ],
            activeSpaceId: spaceId,
          },
        ],
      })

      const sidebar = window.getByTestId('workspace-sidebar')
      const project = window.getByTestId(`workspace-item-${workspaceId}`)
      const space = window.getByTestId(`workspace-space-item-${workspaceId}-${spaceId}`)
      const agent = window.getByTestId(`workspace-agent-item-${workspaceId}-${agentId}`)
      const navigation = window.getByTestId('workspace-sidebar-navigation')
      await expect(sidebar).toHaveClass(/workspace-sidebar--docked/)
      await expect(space).toBeVisible()
      await expect(agent).toBeVisible()

      const dockedProject = await rect(project)
      const dockedNavigation = await rect(navigation)
      const spaceRect = await rect(space)
      const agentRect = await rect(agent)
      expect(dockedNavigation.width).toBeGreaterThan(250)
      expect(dockedNavigation.width).toBeLessThanOrEqual(260)
      expect(dockedProject.x).toBe(spaceRect.x)
      expect(dockedProject.y + dockedProject.height).toBeLessThanOrEqual(spaceRect.y)
      expect(spaceRect.y + spaceRect.height).toBeLessThanOrEqual(agentRect.y + 1)
      // Agents sit inside their Space's group, below its name.
      const cardRect = await rect(window.locator('.workspace-space-group--space').first())
      expect(agentRect.x).toBeGreaterThanOrEqual(cardRect.x)
      expect(agentRect.x + agentRect.width).toBeLessThanOrEqual(cardRect.x + cardRect.width)
      expect(agentRect.x + agentRect.width).toBeLessThanOrEqual(
        dockedNavigation.x + dockedNavigation.width,
      )
      expect(agentRect.height).toBeGreaterThanOrEqual(28)
      // One line at the theme's row height, like a Space row (only touch pointers get 44px), and the
      // whole row selects the agent, not just its text.
      const rowHeight = await sidebar.evaluate(element =>
        parseFloat(getComputedStyle(element).getPropertyValue('--cove-sidebar-row-height')),
      )
      const row = await rect(window.locator('.workspace-agent-item').first())
      expect(Math.abs(row.height - rowHeight)).toBeLessThanOrEqual(1)
      expect(row.height - agentRect.height).toBeLessThanOrEqual(2)

      await window.getByTestId('app-header-sidebar-toggle').click()
      await window.mouse.move(700, 80)
      await expect(sidebar).toHaveClass(/workspace-sidebar--hidden/)
      await expect(sidebar).toBeHidden()
      await expect(navigation).toBeHidden()
      await window.getByTestId('app-header-sidebar-toggle').click()
      await expect(sidebar).toHaveClass(/workspace-sidebar--docked/)
      await expect(navigation).toBeVisible()
      await expect(agent).toBeVisible()
      await expect.poll(() => rect(navigation)).toEqual(dockedNavigation)
      expect(await rect(project)).toEqual(dockedProject)
      // Agent recovery updates status text and row heights independently of sidebar layout.
      expect(await rect(space)).toMatchObject({ x: spaceRect.x, width: spaceRect.width })
      expect(await rect(agent)).toMatchObject({ x: agentRect.x, width: agentRect.width })
    } finally {
      await electronApp.close()
    }
  })
})
