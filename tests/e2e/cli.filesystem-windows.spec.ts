import { expect, test, type ElectronApplication } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, removePathWithRetry, seedWorkspaceState } from './workspace-canvas.helpers'
import { personCli } from './cli.acceptance.helpers'

const projectId = 'cli-files-project'
const spaceId = 'cli-files-space'

test('node create document and folder open live windows that node delete removes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opencove-cli-files-'))
  const workspace = join(root, 'project')
  const profile = join(root, 'profile')
  let app: ElectronApplication | undefined
  try {
    await mkdir(join(workspace, 'src'), { recursive: true })
    await writeFile(join(workspace, 'README.md'), '# Canvas files\nOpened from the CLI.\n')
    await writeFile(join(workspace, 'src', 'index.ts'), 'export const ready = true\n')
    await writeFile(join(workspace, 'src', 'theme.ts'), 'export const theme = "pixel"\n')
    const launched = await launchApp({
      userDataDir: profile,
      cleanupUserDataDir: false,
      env: { OPENCOVE_TEST_WORKSPACE: workspace, OPENCOVE_E2E_DISABLE_CRASH_FALLBACK: '1' },
    })
    app = launched.electronApp
    const page = launched.window
    await seedWorkspaceState(page, {
      activeWorkspaceId: projectId,
      settings: { language: 'en', nodeCreationPixelEffectEnabled: false },
      workspaces: [
        {
          id: projectId,
          name: 'CLI files',
          path: workspace,
          activeSpaceId: spaceId,
          nodes: [],
          spaces: [
            {
              id: spaceId,
              name: 'Sources',
              directoryPath: workspace,
              nodeIds: [],
              rect: { x: 0, y: 0, width: 1400, height: 900 },
            },
          ],
        },
      ],
    })
    await expect(page.getByTestId(`workspace-space-label-${spaceId}`)).toHaveText('Sources')

    // The path is relative to the caller's working directory, as in a shell.
    const document = await personCli(
      profile,
      ['node', 'create', 'document', 'README.md', '--space', 'Sources'],
      workspace,
    )
    const documentNode = document.node as { id: string; kind: string; spaceId: string }
    expect(documentNode).toMatchObject({ kind: 'document', spaceId })
    const folder = await personCli(
      profile,
      ['node', 'create', 'folder', 'src', '--space', 'Sources'],
      workspace,
    )
    const folderNode = folder.node as { id: string; kind: string; spaceId: string }
    expect(folderNode).toMatchObject({ kind: 'folder', spaceId })

    // No reload: the open window picks both up.
    const documentWindow = page.locator(`[data-id="${documentNode.id}"]`)
    await expect(documentWindow.locator('.document-node')).toBeVisible({ timeout: 15_000 })
    await expect(documentWindow.locator('.document-node__title-text')).toHaveText('README.md')
    await expect(
      documentWindow.locator('[data-testid="document-node-markdown-preview"]'),
    ).toContainText('Opened from the CLI.', {
      timeout: 15_000,
    })

    const folderWindow = page.locator(`[data-id="${folderNode.id}"]`)
    await expect(folderWindow).toBeVisible({ timeout: 15_000 })
    // Dropping a folder from the Explorer opens it compact; expand it the way a person would.
    const compact = folderWindow.locator('.cove-collapsed-card')
    const openedCompact = await compact.isVisible()
    test.info().annotations.push({
      type: 'folder-opened',
      description: openedCompact ? 'compact' : 'expanded',
    })
    if (openedCompact) {
      await expect(compact.locator('.cove-collapsed-card__title')).toHaveText('src')
      await page.locator('.react-flow__controls-fitview').click()
      await compact.getByTestId('node-expand').click()
    }
    const folderView = folderWindow.locator('.folder-node')
    await expect(folderView).toBeVisible()
    await expect(folderView.locator('.document-node__title-text')).toHaveText('src')
    await expect(folderView.locator('.workspace-space-explorer__entry-label')).toHaveText([
      'index.ts',
      'theme.ts',
    ])
    await test.info().attach('cli-document-and-folder', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    const deleted = await personCli(profile, [
      'node',
      'delete',
      '--node',
      documentNode.id,
      '--node',
      folderNode.id,
    ])
    expect(deleted).toMatchObject({ changed: 2, failed: 0 })
    await expect(documentWindow).toHaveCount(0)
    await expect(folderWindow).toHaveCount(0)
  } finally {
    try {
      await app?.close()
    } finally {
      await removePathWithRetry(root)
    }
  }
})
