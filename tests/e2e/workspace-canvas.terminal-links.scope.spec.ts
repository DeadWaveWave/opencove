import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { CreateMountResult } from '../../src/shared/contracts/dto'
import {
  launchApp,
  seedWorkspaceState,
  testWorkspacePath,
  removePathWithRetry,
  createTestUserDataDir,
} from './workspace-canvas.helpers'
import {
  clearTerminalLinkSelection,
  printTerminalLinkFixture,
  terminalLinkCellPoint,
} from './workspace-canvas.terminal-links.helpers'
import { attachFailureFrame } from './diagnostics'

const sourceId = 'link-source'
const spaceId = 'source-space'
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
const actions = '[data-testid="terminal-link-actions"][role="dialog"]'
const MOUNT_SPELLING_ROW = 8

async function documents(window: Page) {
  return window.evaluate(async () => {
    const raw = await window.opencoveApi.persistence.readWorkspaceStateRaw()
    const state = JSON.parse(raw!) as {
      workspaces: Array<{
        nodes: Array<{
          id: string
          kind: string
          task?: { uri: string }
          workerBinding?: { endpointId: string; mountId: string | null }
        }>
        spaces: Array<{ id: string; nodeIds: string[] }>
      }>
    }
    const workspace = state.workspaces[0]
    return workspace.nodes
      .filter(node => node.kind === 'document')
      .map(node => ({
        uri: node.task?.uri,
        binding: node.workerBinding,
        spaceId: workspace.spaces.find(space => space.nodeIds.includes(node.id))?.id,
      }))
  })
}

for (const scenario of [
  'approved-outside-mount',
  'consent-file',
  'consent-cancel',
  'inside-mount',
  // #995: the mount root is a symlink, and the terminal prints the file's real path.
  'symlinked-mount-root',
] as const) {
  test(`terminal paths: ${scenario}`, async ({ browserName }, testInfo) => {
    void browserName
    const root = path.join(
      testWorkspacePath,
      'artifacts',
      'e2e',
      'terminal-link-scope',
      randomUUID(),
    )
    const approvedRoot = path.join(root, 'approved')
    const realMountRoot = path.join(approvedRoot, 'mount')
    const mountRoot =
      scenario === 'symlinked-mount-root' ? path.join(root, 'linked', 'mount') : realMountRoot
    const privateRoot = path.join(root, 'private')
    await mkdir(realMountRoot, { recursive: true })
    await mkdir(privateRoot, { recursive: true })
    if (scenario === 'symlinked-mount-root') {
      // A junction on Windows, where a symbolic link needs a privilege.
      await symlink(approvedRoot, path.join(root, 'linked'), 'junction')
    }
    const filePath = path.join(
      scenario === 'inside-mount' || scenario === 'symlinked-mount-root'
        ? realMountRoot
        : scenario === 'approved-outside-mount'
          ? approvedRoot
          : privateRoot,
      'note.txt',
    )
    const siblingPath = path.join(path.dirname(filePath), 'sibling.txt')
    await writeFile(filePath, 'LINK_SCOPE_CONTENT\n')
    await writeFile(siblingPath, 'PRIVATE_SIBLING\n')
    const mountFilePath = path.join(mountRoot, path.basename(filePath))
    const uri = pathToFileURL(scenario === 'symlinked-mount-root' ? mountFilePath : filePath).href
    const userDataDir = await createTestUserDataDir()
    const env = {
      OPENCOVE_TEST_WORKSPACE: approvedRoot,
      OPENCOVE_TEST_PATH_CONSENT: scenario === 'consent-file' ? 'file' : 'cancel',
    }
    let app = await launchApp({ env, userDataDir, cleanupUserDataDir: false })
    try {
      const { window } = app
      const projectId = randomUUID()
      const mount = await window.evaluate(
        async ({ rootPath, projectId: sourceProjectId }) => {
          return await window.opencoveApi.controlSurface.invoke<CreateMountResult>({
            kind: 'command',
            id: 'mount.create',
            payload: { projectId: sourceProjectId, endpointId: 'local', rootPath, name: 'source' },
          })
        },
        { rootPath: mountRoot, projectId },
      )
      const mountId = mount.mount.mountId
      // Plain terminals do not inherit a Space's mount. Bind explicitly to exercise the same
      // source route carried by Space agents; cancellation also covers an unbound terminal.
      const binding = {
        endpointId: 'local',
        mountId: scenario === 'consent-cancel' ? null : mountId,
      }
      const source = {
        id: sourceId,
        title: 'link-source',
        position: { x: 100, y: 110 },
        width: 720,
        height: 340,
        executionDirectory: mountRoot,
        workerBinding: binding,
      }
      await seedWorkspaceState(window, {
        activeWorkspaceId: projectId,
        workspaces: [
          {
            id: projectId,
            name: 'Links',
            path: mountRoot,
            nodes: [source],
            spaces: [
              {
                id: spaceId,
                name: 'Source',
                directoryPath: mountRoot,
                targetMountId: mountId,
                nodeIds: [sourceId],
                rect: { x: 60, y: 60, width: 850, height: 500 },
              },
            ],
          },
        ],
        settings: { language: 'en', canvasInputMode: 'mouse' },
      })
      await expect(window.locator(`[data-id="${sourceId}"] .terminal-node`)).toHaveCount(1)
      await printTerminalLinkFixture(
        window,
        sourceId,
        scenario === 'symlinked-mount-root'
          ? `${filePath}\x1b[${MOUNT_SPELLING_ROW};1H${mountFilePath}\r\n`
          : `${filePath}\r\n`,
      )
      await expect(
        window.locator(`[data-id="${sourceId}"] [data-cove-source-key]`),
      ).toHaveAttribute(
        'data-cove-source-key',
        new RegExp(JSON.stringify(binding.mountId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      )
      const point = await terminalLinkCellPoint(window, sourceId, 3, 1)
      if (scenario === 'consent-cancel') {
        await window.mouse.click(point.x, point.y)
        await expect(window.locator(actions)).toContainText('outside the approved folders')
        await testInfo.attach('path-consent-card', {
          body: await window.screenshot(),
          contentType: 'image/png',
        })
        await window
          .locator(actions)
          .getByRole('button', { name: 'Open file…', exact: true })
          .click()
        await expect(window.locator(actions)).toBeHidden()
        await expect(window.locator('.document-node')).toHaveCount(0)
        await expect(window.locator(`[data-id="${sourceId}"] .xterm-helper-textarea`)).toBeFocused()
        expect(await documents(window)).toEqual([])
      } else {
        await window.keyboard.down(modifier)
        await window.mouse.click(point.x, point.y)
        await window.keyboard.up(modifier)
        await expect(window.locator('.document-node')).toHaveCount(1)
        const expected = [
          {
            uri,
            binding: {
              endpointId: 'local',
              mountId:
                scenario === 'inside-mount' || scenario === 'symlinked-mount-root' ? mountId : null,
            },
            spaceId,
          },
        ]
        await expect.poll(() => documents(window)).toEqual(expected)
        await expect(window.locator('.document-node')).toContainText('LINK_SCOPE_CONTENT')
        if (scenario === 'symlinked-mount-root') {
          // The same file by the mount's spelling is the same window.
          await window.locator('.document-node').getByTestId('node-collapse').click()
          await expect(window.locator('.document-node')).toBeHidden()
          await window.locator('.react-flow__controls-fitview').click()
          await clearTerminalLinkSelection(window, sourceId)
          const mountPoint = await terminalLinkCellPoint(window, sourceId, 3, MOUNT_SPELLING_ROW)
          await window.keyboard.down(modifier)
          await window.mouse.click(mountPoint.x, mountPoint.y)
          await window.keyboard.up(modifier)
          await expect(window.locator('.document-node')).toBeVisible()
          expect(await documents(window)).toEqual(expected)
        }
        if (scenario === 'consent-file') {
          const siblingError = await window.evaluate(async siblingUri => {
            try {
              await window.opencoveApi.filesystem.stat({ uri: siblingUri })
              return null
            } catch (error) {
              return (error as { code?: string }).code
            }
          }, pathToFileURL(siblingPath).href)
          expect(siblingError).toBe('common.approved_path_required')
        }
        if (scenario === 'approved-outside-mount') {
          await app.electronApp.close()
          app = await launchApp({ env, userDataDir, cleanupUserDataDir: false })
          await expect.poll(() => documents(app.window)).toEqual(expected)
          await expect(app.window.locator('.document-node')).toContainText('LINK_SCOPE_CONTENT')
        }
      }
    } catch (error) {
      await attachFailureFrame(app.window, testInfo)
      throw error
    } finally {
      await app.electronApp.close()
      await removePathWithRetry(userDataDir)
      await removePathWithRetry(root)
    }
  })
}
