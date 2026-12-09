import { expect, test } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'path'
import {
  clearAndSeedWorkspace,
  dragMouse,
  launchApp,
  readCanvasViewport,
  removePathWithRetry,
  seededWorkspaceId,
  testWorkspacePath,
} from './workspace-canvas.helpers'
import { resolveE2ETmpDir } from './workspace-canvas.testUtils'

test.describe('Workspace Canvas - Space Explorer', () => {
  test('shows an error when the space directory is outside approved roots', async ({
    browserName,
  }, testInfo) => {
    const fixtureDir = path.join(
      resolveE2ETmpDir(),
      'opencove-e2e-unapproved-space-explorer',
      randomUUID(),
    )

    await mkdir(fixtureDir, { recursive: true })
    await writeFile(path.join(fixtureDir, 'hello.md'), 'hello', 'utf8')

    const { electronApp, window } = await launchApp()

    try {
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: 'space-unapproved-anchor',
            title: 'Anchor note',
            position: { x: 600, y: 460 },
            width: 320,
            height: 220,
            kind: 'note',
            task: {
              text: 'Keep this space alive',
            },
          },
        ],
        {
          spaces: [
            {
              id: 'space-unapproved',
              name: 'Unapproved Space',
              directoryPath: fixtureDir,
              nodeIds: ['space-unapproved-anchor'],
              rect: {
                x: 340,
                y: 280,
                width: 620,
                height: 420,
              },
            },
          ],
          activeSpaceId: 'space-unapproved',
          // Raw state writes approve Space directories (#427), so this case seeds through the
          // renderer's writeAppState, which never approves roots.
          approveRoots: false,
        },
      )

      const filesPill = window.locator('[data-testid="workspace-space-files-space-unapproved"]')
      await expect(filesPill).toBeVisible()
      await filesPill.click()

      const explorer = window.locator('[data-testid="workspace-space-explorer"]')
      await expect(explorer).toBeVisible()

      const errorState = explorer.locator('.workspace-space-explorer__state--error')
      await expect(errorState).toBeVisible()
      await expect(errorState).toContainText('approved workspaces')
      // The folder can be approved from here; retrying cannot help until it is.
      await expect(errorState.getByRole('button', { name: 'Approve folder' })).toBeVisible()
      await expect(errorState.getByRole('button', { name: 'Retry' })).toHaveCount(0)

      await testInfo.attach(`space-explorer-unapproved-${browserName}`, {
        body: await window.screenshot(),
        contentType: 'image/png',
      })
    } finally {
      await electronApp.close()
      await removePathWithRetry(fixtureDir)
    }
  })

  // #888: a Space whose directory is outside the folder its mount covers has no mount, so its
  // Files window reads the folder it is in (approved, like any state-write folder) and lists it.
  test('lists a Space directory outside the project folder', async () => {
    const fixtureDir = path.join(
      resolveE2ETmpDir(),
      'opencove-e2e-outside-mount-space-explorer',
      randomUUID(),
    )

    await mkdir(fixtureDir, { recursive: true })
    await writeFile(path.join(fixtureDir, 'hello.md'), 'hello', 'utf8')

    const { electronApp, window } = await launchApp()

    try {
      const seed = async (targetMountId: string | null) =>
        await clearAndSeedWorkspace(
          window,
          [
            {
              id: 'space-outside-anchor',
              title: 'Anchor note',
              position: { x: 600, y: 460 },
              width: 320,
              height: 220,
              kind: 'note',
              task: { text: 'Keep this space alive' },
            },
          ],
          {
            spaces: [
              {
                id: 'space-outside',
                name: 'Outside Space',
                directoryPath: fixtureDir,
                targetMountId,
                nodeIds: ['space-outside-anchor'],
                rect: { x: 340, y: 280, width: 620, height: 420 },
              },
            ],
            activeSpaceId: 'space-outside',
          },
        )

      // The state a worktree created beside the project, or a synced Space, leaves behind: the
      // Space is bound to the project's mount while its directory is outside the mount root.
      await seed(null)
      const mountId = await window.evaluate(async projectId => {
        const result = await window.opencoveApi.controlSurface.invoke<{
          mounts: Array<{ mountId: string }>
        }>({ kind: 'query', id: 'mount.list', payload: { projectId } })
        return result.mounts[0]?.mountId ?? null
      }, seededWorkspaceId)
      expect(mountId).not.toBeNull()
      await seed(mountId)

      const filesPill = window.locator('[data-testid="workspace-space-files-space-outside"]')
      await expect(filesPill).toBeVisible()
      await filesPill.click()

      const explorer = window.locator('[data-testid="workspace-space-explorer"]')
      await expect(explorer).toBeVisible()
      await expect(explorer.getByText('hello.md')).toBeVisible()
      await expect(explorer.locator('.workspace-space-explorer__state--error')).toHaveCount(0)
    } finally {
      await electronApp.close()
      await removePathWithRetry(fixtureDir)
    }
  })

  test('keeps the canvas clipped and does not show the root branch badge when Explorer opens', async ({
    browserName,
  }, testInfo) => {
    const { electronApp, window } = await launchApp()

    try {
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: 'space-root-anchor',
            title: 'Root anchor',
            position: { x: 380, y: 320 },
            width: 320,
            height: 220,
            kind: 'note',
            task: {
              text: 'Keep root space visible',
            },
          },
        ],
        {
          spaces: [
            {
              id: 'space-root-explorer',
              name: 'Root Explorer',
              directoryPath: testWorkspacePath,
              nodeIds: ['space-root-anchor'],
              rect: {
                x: 340,
                y: 280,
                width: 920,
                height: 520,
              },
            },
          ],
          activeSpaceId: 'space-root-explorer',
          settings: { uiTheme: 'light' },
        },
      )

      const branchBadge = window.locator(
        '[data-testid="workspace-space-worktree-branch-space-root-explorer"]',
      )
      await expect(branchBadge).toHaveCount(0)

      const filesPill = window.locator('[data-testid="workspace-space-files-space-root-explorer"]')
      await expect(filesPill).toBeVisible()
      await filesPill.click()

      const explorer = window.locator('[data-testid="workspace-space-explorer"]')
      await expect(explorer).toBeVisible()
      // The Explorer body is keyed by its root, so it mounts once while the root resolves and
      // again when it resolves. Inspect the settled body: an element read across that swap is
      // detached, and a detached element reports an empty value for every computed style.
      await expect(explorer.getByText('package.json', { exact: true })).toBeVisible()
      await expect(explorer).toHaveCSS('border-radius', '8px')
      const header = explorer.locator('.workspace-space-explorer__header')
      await expect(header.getByRole('button')).toHaveCount(1)
      await expect(header.getByRole('radio')).toHaveCount(2)
      await Promise.all([
        ...['Icons', 'List'].map(name =>
          expect(header.getByRole('radio', { name, exact: true })).toBeVisible(),
        ),
        expect(header.getByRole('button', { name: 'Close', exact: true })).toBeVisible(),
      ])
      await expect(header.locator('[data-cove-pixel-icon="focus"]')).toHaveCount(0)
      const chrome = await header.evaluate(element => ({
        band: getComputedStyle(element, '::before').backgroundImage,
        material: getComputedStyle(element).backdropFilter,
        titleRow: getComputedStyle(
          element.querySelector('.workspace-space-explorer__identity-copy')!,
        ).display,
      }))
      expect(chrome.band).toContain('linear-gradient')
      // Pixel sets no header blur; the header is a pre-composited tint.
      expect(chrome.material).toBe('none')
      expect(chrome.titleRow).toBe('flex')
      const contentOverflow = await explorer.evaluate(element =>
        Array.from(
          element.querySelectorAll<HTMLElement>(
            '.workspace-space-explorer__header, .workspace-space-explorer__toolbar, .workspace-space-explorer__tree',
          ),
        ).some(child => child.scrollWidth > child.clientWidth + 1),
      )
      expect(contentOverflow).toBe(false)

      const layoutOverflow = await window.evaluate(() => {
        const main = document.querySelector('.workspace-main') as HTMLElement | null
        if (!main) {
          return null
        }

        return {
          hasHorizontalOverflow: main.scrollWidth > main.clientWidth + 1,
          hasVerticalOverflow: main.scrollHeight > main.clientHeight + 1,
        }
      })

      expect(layoutOverflow).toEqual({
        hasHorizontalOverflow: false,
        hasVerticalOverflow: false,
      })

      await window.waitForTimeout(1_500)
      await expect(branchBadge).toHaveCount(0)
      await testInfo.attach(`space-explorer-light-${browserName}`, {
        body: await explorer.screenshot(),
        contentType: 'image/png',
      })
    } finally {
      await electronApp.close()
    }
  })

  test('resizes as a canvas window and remains open across viewport moves', async () => {
    const fixtureDir = path.join(
      testWorkspacePath,
      'artifacts',
      'e2e',
      'space-explorer',
      randomUUID(),
    )

    await mkdir(fixtureDir, { recursive: true })
    await writeFile(path.join(fixtureDir, 'hello.md'), 'hello', 'utf8')

    const { electronApp, window } = await launchApp()

    try {
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: 'space-explorer-anchor',
            title: 'Anchor note',
            position: { x: 380, y: 320 },
            width: 320,
            height: 220,
            kind: 'note',
            task: {
              text: 'Keep this space alive',
            },
          },
          {
            id: 'space-away-anchor',
            title: 'Away note',
            position: { x: 2480, y: 1560 },
            width: 320,
            height: 220,
            kind: 'note',
            task: {
              text: 'Move viewport away',
            },
          },
        ],
        {
          spaces: [
            {
              id: 'space-explorer',
              name: 'Explorer Space',
              directoryPath: fixtureDir,
              nodeIds: ['space-explorer-anchor'],
              rect: {
                x: 340,
                y: 280,
                width: 960,
                height: 520,
              },
            },
            {
              id: 'space-away',
              name: 'Away Space',
              directoryPath: testWorkspacePath,
              nodeIds: ['space-away-anchor'],
              rect: {
                x: 2440,
                y: 1520,
                width: 680,
                height: 440,
              },
            },
          ],
          activeSpaceId: 'space-explorer',
        },
      )

      const filesPill = window.locator('[data-testid="workspace-space-files-space-explorer"]')
      await expect(filesPill).toBeVisible()
      await filesPill.click()

      const explorer = window.locator('[data-testid="workspace-space-explorer"]')
      await expect(explorer).toBeVisible()
      const viewportHeight = await window.evaluate(() => window.innerHeight)
      const explorerBox = await explorer.boundingBox()
      if (!explorerBox) {
        throw new Error('Explorer bounding box unavailable')
      }
      expect(Math.ceil(explorerBox.y + explorerBox.height)).toBeLessThanOrEqual(viewportHeight)

      const readExplorerWidth = async (): Promise<number> =>
        Math.round((await explorer.boundingBox())?.width ?? 0)
      await expect.poll(readExplorerWidth).toBeGreaterThan(240)
      await window.waitForTimeout(150)

      const boxBefore = await explorer.boundingBox()
      if (!boxBefore) {
        throw new Error('Explorer bounding box unavailable')
      }

      const resizeHandle = explorer.getByTestId('workspace-space-explorer-resizer-right')
      await expect(resizeHandle).toBeVisible()
      const handleBox = await resizeHandle.boundingBox()
      if (!handleBox) {
        throw new Error('Resize handle bounding box unavailable')
      }

      const startPoint = {
        x: handleBox.x + handleBox.width / 2,
        y: handleBox.y + handleBox.height / 2,
      }

      await dragMouse(window, {
        start: startPoint,
        end: { x: startPoint.x + 160, y: startPoint.y },
        steps: 20,
        settleAfterPressMs: 64,
        settleBeforeReleaseMs: 96,
        settleAfterReleaseMs: 64,
      })

      await expect
        .poll(readExplorerWidth)
        .toBeGreaterThanOrEqual(Math.min(Math.round(boxBefore.width) + 20, 360))

      const zoomBefore = (await readCanvasViewport(window)).zoom
      const explorerBoxBeforeZoom = await explorer.boundingBox()
      if (!explorerBoxBeforeZoom) {
        throw new Error('Explorer bounding box unavailable before zoom')
      }

      const zoomInButton = window.locator('.react-flow__controls-zoomin')
      await expect(zoomInButton).toBeVisible()
      await zoomInButton.click({ force: true })
      await zoomInButton.click({ force: true })

      await expect
        .poll(async () => (await readCanvasViewport(window)).zoom)
        .toBeGreaterThan(zoomBefore + 0.01)

      const zoomAfter = (await readCanvasViewport(window)).zoom
      const explorerBoxAfterZoom = await explorer.boundingBox()
      if (!explorerBoxAfterZoom) {
        throw new Error('Explorer bounding box unavailable after zoom')
      }
      const expectedScaledWidth = explorerBoxBeforeZoom.width * (zoomAfter / zoomBefore)
      expect(Math.abs(explorerBoxAfterZoom.width - expectedScaledWidth)).toBeLessThanOrEqual(8)

      await window.locator('[data-testid="workspace-space-switch-space-away"]').click()
      await expect(explorer).toHaveCount(1)
    } finally {
      await electronApp.close()
      await removePathWithRetry(fixtureDir)
    }
  })
})
