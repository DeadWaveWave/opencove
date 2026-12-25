import { expect, test } from '@playwright/test'
import {
  launchApp,
  seedWorkspaceState,
  storageKey,
  testWorkspacePath,
} from './workspace-canvas.helpers'

test.describe('Workspace Canvas - Sidebar Workspaces', () => {
  test('keeps settings visible while the project list scrolls', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await seedWorkspaceState(window, {
        activeWorkspaceId: 'workspace-scroll-0',
        workspaces: Array.from({ length: 40 }, (_, index) => ({
          id: `workspace-scroll-${index}`,
          name: `workspace-scroll-${index}`,
          path: `${testWorkspacePath}-scroll-${index}`,
          nodes: [],
        })),
      })

      const sidebar = window.locator('.workspace-sidebar')
      const sidebarList = window.locator('.workspace-sidebar__list')
      const settingsButton = window.locator('[data-testid="app-header-settings"]')
      const lastWorkspace = window.getByTestId('workspace-item-workspace-scroll-39')

      await expect(settingsButton).toBeVisible()

      const sidebarMetrics = await sidebarList.evaluate(element => {
        element.scrollTop = element.scrollHeight

        return {
          clientHeight: element.clientHeight,
          scrollHeight: element.scrollHeight,
          scrollTop: element.scrollTop,
        }
      })
      const pageMetrics = await window.evaluate(() => {
        const doc = document.documentElement
        const body = document.body

        return {
          documentScrollHeight: doc.scrollHeight,
          documentClientHeight: doc.clientHeight,
          bodyScrollHeight: body.scrollHeight,
          bodyClientHeight: body.clientHeight,
        }
      })

      expect(sidebarMetrics.scrollHeight).toBeGreaterThan(sidebarMetrics.clientHeight)
      expect(sidebarMetrics.scrollTop).toBeGreaterThan(0)
      expect(pageMetrics.documentScrollHeight).toBeLessThanOrEqual(
        pageMetrics.documentClientHeight + 1,
      )
      expect(pageMetrics.bodyScrollHeight).toBeLessThanOrEqual(pageMetrics.bodyClientHeight + 1)
      await expect(lastWorkspace).toBeVisible()
      await expect(lastWorkspace).toHaveAccessibleName('workspace-scroll-39')
      await expect(sidebar).toBeVisible()
      await expect(settingsButton).toBeVisible()
    } finally {
      await electronApp.close()
    }
  })

  test('preserves sidebar scroll position between expanded and collapsed modes', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await seedWorkspaceState(window, {
        activeWorkspaceId: 'workspace-scroll-toggle-0',
        workspaces: Array.from({ length: 28 }, (_, index) => ({
          id: `workspace-scroll-toggle-${index}`,
          name: `workspace-scroll-toggle-${index}`,
          path: `${testWorkspacePath}-scroll-toggle-${index}`,
          nodes: [],
        })),
      })

      const toggleButton = window.locator('[data-testid="app-header-sidebar-toggle"]')
      const dockedList = window.locator('.workspace-sidebar__list')

      await expect(dockedList).toBeVisible()
      await expect(dockedList).toHaveAttribute('data-cove-scroll-fade', 'bottom')
      const dockedListHandle = await dockedList.elementHandle()
      if (!dockedListHandle) {
        throw new Error('Docked sidebar list element not available')
      }

      const dockedMetrics = await dockedList.evaluate(element => {
        const maxScrollTop = element.scrollHeight - element.clientHeight
        element.scrollTop = maxScrollTop / 2
        element.dispatchEvent(new Event('scroll', { bubbles: true }))

        return {
          maxScrollTop,
          scrollTop: element.scrollTop,
        }
      })

      expect(dockedMetrics.scrollTop).toBeGreaterThan(0)
      await expect(dockedList).toHaveAttribute('data-cove-scroll-fade', 'both')

      await toggleButton.click()
      await window.mouse.move(700, 80)
      await expect(window.getByTestId('workspace-sidebar')).toHaveClass(/workspace-sidebar--hidden/)

      const hiddenList = window.locator('.workspace-sidebar__list')
      await expect(hiddenList).toBeHidden()
      await expect(hiddenList).toHaveAttribute('data-cove-scroll-fade', 'both')

      const hiddenMetrics = await hiddenList.evaluate(element => ({
        maxScrollTop: element.scrollHeight - element.clientHeight,
        scrollTop: element.scrollTop,
      }))
      const dockedRatio = dockedMetrics.scrollTop / dockedMetrics.maxScrollTop
      const hiddenRatio = hiddenMetrics.scrollTop / hiddenMetrics.maxScrollTop

      expect(hiddenMetrics.scrollTop).toBeGreaterThan(0)
      expect(Math.abs(hiddenRatio - dockedRatio)).toBeLessThan(0.08)
      expect(
        await dockedListHandle.evaluate(
          element => document.querySelector('.workspace-sidebar__list') === element,
        ),
      ).toBe(true)
      await dockedListHandle.dispose()

      await toggleButton.click()
      await expect(dockedList).toBeVisible()
      await expect(dockedList).toHaveAttribute('data-cove-scroll-fade', 'both')
      await expect
        .poll(async () => await dockedList.evaluate(element => element.scrollTop))
        .toBeGreaterThan(0)
    } finally {
      await electronApp.close()
    }
  })

  test('shows one project tree, unfolds another in place and switches to its agent', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await seedWorkspaceState(window, {
        activeWorkspaceId: 'workspace-a',
        workspaces: [
          {
            id: 'workspace-a',
            name: 'workspace-a',
            path: testWorkspacePath,
            nodes: [
              {
                id: 'agent-node-a',
                title: 'codex · gpt-5.2-codex',
                position: { x: 120, y: 120 },
                width: 520,
                height: 320,
                kind: 'agent',
                status: 'running',
                startedAt: '2026-02-09T08:00:00.000Z',
                endedAt: null,
                exitCode: null,
                lastError: null,
                agent: {
                  provider: 'codex',
                  prompt: 'task a',
                  model: 'gpt-5.2-codex',
                  effectiveModel: 'gpt-5.2-codex',
                  launchMode: 'new',
                  resumeSessionId: null,
                  executionDirectory: testWorkspacePath,
                  directoryMode: 'workspace',
                  customDirectory: null,
                  shouldCreateDirectory: false,
                },
              },
            ],
          },
          {
            id: 'workspace-b',
            name: 'workspace-b',
            path: `${testWorkspacePath}-b`,
            nodes: [
              {
                id: 'agent-node-b',
                title: 'claude · claude-opus-4-6',
                position: { x: 560, y: 420 },
                width: 520,
                height: 320,
                kind: 'agent',
                status: 'running',
                startedAt: '2026-02-09T09:00:00.000Z',
                endedAt: null,
                exitCode: null,
                lastError: null,
                agent: {
                  provider: 'claude-code',
                  prompt: 'task b',
                  model: 'claude-opus-4-6',
                  effectiveModel: 'claude-opus-4-6',
                  launchMode: 'new',
                  resumeSessionId: null,
                  executionDirectory: `${testWorkspacePath}-b`,
                  directoryMode: 'workspace',
                  customDirectory: null,
                  shouldCreateDirectory: false,
                },
              },
            ],
          },
        ],
      })

      const projectA = window.getByTestId('workspace-item-workspace-a')
      const projectB = window.getByTestId('workspace-item-workspace-b')
      const agentA = window.getByTestId('workspace-agent-item-workspace-a-agent-node-a')
      const agentB = window.getByTestId('workspace-agent-item-workspace-b-agent-node-b')
      await expect(window.locator('[data-testid^="workspace-project-navigation-"]')).toHaveCount(1)
      await expect(agentA).toBeVisible()
      await expect(agentB).toHaveCount(0)

      await window.getByTestId('workspace-project-unfold-workspace-b').click()
      await expect(agentB).toBeVisible()
      await expect(projectA).toHaveAttribute('aria-current', 'page')
      await expect(agentA).toBeVisible()
      await agentB.click()
      await expect(projectB).toHaveAttribute('aria-current', 'page')
      await expect(window.locator('.terminal-node__header').first()).toContainText(
        'claude-opus-4-6',
      )

      await projectA.click()
      await expect(agentA).toBeVisible()
      await agentA.click()
      await expect(projectA).toHaveAttribute('aria-current', 'page')
      await expect(window.locator('.terminal-node__header').first()).toContainText('gpt-5.2-codex')
    } finally {
      await electronApp.close()
    }
  })

  test('removes project from sidebar via right-click menu', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await seedWorkspaceState(window, {
        activeWorkspaceId: 'workspace-remove-b',
        workspaces: [
          {
            id: 'workspace-remove-a',
            name: 'workspace-remove-a',
            path: testWorkspacePath,
            nodes: [],
          },
          {
            id: 'workspace-remove-b',
            name: 'workspace-remove-b',
            path: `${testWorkspacePath}-b`,
            nodes: [],
          },
        ],
      })

      const targetWorkspace = window
        .locator('.workspace-item')
        .filter({ has: window.locator('.workspace-item__name', { hasText: 'workspace-remove-b' }) })
        .first()
      await expect(targetWorkspace).toBeVisible()

      await targetWorkspace.click({ button: 'right' })

      const removeButton = window.locator(
        '[data-testid="workspace-project-remove-workspace-remove-b"]',
      )
      await expect(removeButton).toBeVisible()

      await removeButton.click()

      const removeDialog = window.locator('[data-testid="workspace-project-delete-confirmation"]')
      await expect(removeDialog).toBeVisible()
      await expect(removeDialog).toContainText('workspace-remove-b')

      await window.locator('[data-testid="workspace-project-delete-confirm"]').click()
      await expect(removeDialog).toHaveCount(0)

      await expect(window.locator('.workspace-item')).toHaveCount(1)
      await expect(window.locator('.workspace-item[aria-current="page"]')).toContainText(
        'workspace-remove-a',
      )

      await expect
        .poll(
          async () => {
            return await window.evaluate(async key => {
              void key

              const raw = await window.opencoveApi.persistence.readWorkspaceStateRaw()
              if (!raw) {
                return null
              }

              const parsed = JSON.parse(raw) as {
                activeWorkspaceId?: string | null
                workspaces?: Array<{
                  id?: string
                }>
              }

              return {
                activeWorkspaceId:
                  typeof parsed.activeWorkspaceId === 'string' ? parsed.activeWorkspaceId : null,
                workspaceIds: (parsed.workspaces ?? [])
                  .map(workspace => (typeof workspace.id === 'string' ? workspace.id : ''))
                  .filter(id => id.length > 0),
              }
            }, storageKey)
          },
          { timeout: 10_000 },
        )
        .toEqual({
          activeWorkspaceId: 'workspace-remove-a',
          workspaceIds: ['workspace-remove-a'],
        })
    } finally {
      await electronApp.close()
    }
  })

  test('shows the open-in-file-manager action in the project context menu', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await seedWorkspaceState(window, {
        activeWorkspaceId: 'workspace-open-b',
        workspaces: [
          {
            id: 'workspace-open-a',
            name: 'workspace-open-a',
            path: testWorkspacePath,
            nodes: [],
          },
          {
            id: 'workspace-open-b',
            name: 'workspace-open-b',
            path: `${testWorkspacePath}-b`,
            nodes: [],
          },
        ],
      })

      const targetWorkspace = window
        .locator('.workspace-item')
        .filter({ has: window.locator('.workspace-item__name', { hasText: 'workspace-open-b' }) })
        .first()
      await expect(targetWorkspace).toBeVisible()

      await targetWorkspace.click({ button: 'right' })

      await expect(
        window.locator('[data-testid="workspace-project-manage-mounts-workspace-open-b"]'),
      ).toBeVisible()
      await expect(
        window.locator('[data-testid="workspace-project-open-in-file-manager-workspace-open-b"]'),
      ).toBeVisible()
      await expect(
        window.locator('[data-testid="workspace-project-remove-workspace-open-b"]'),
      ).toBeVisible()
    } finally {
      await electronApp.close()
    }
  })
})
