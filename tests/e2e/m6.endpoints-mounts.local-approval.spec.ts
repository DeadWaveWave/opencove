import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { createLocalOnlyProjectViaWizard } from './m6.endpoints-mounts.addProjectWizard.steps'
import { findEmptyPanePoint } from './workspace-canvas.pane.helpers'
import { launchApp, removePathWithRetry, testWorkspacePath } from './workspace-canvas.helpers'

test('a typed local project root permits a root-canvas terminal without restarting', async () => {
  const projectRoot = await realpath(await mkdtemp(path.join(tmpdir(), 'opencove-typed-root-')))
  // The launch helper pre-approves testWorkspacePath; using a child would hide the bug.
  const relativeRoot = path.relative(testWorkspacePath, projectRoot)
  expect(relativeRoot.startsWith(`..${path.sep}`) || path.isAbsolute(relativeRoot)).toBe(true)
  const { electronApp, window } = await launchApp()
  try {
    const workerStatus = await window.evaluate(() => window.opencoveApi.worker.getStatus())
    expect(workerStatus.connection?.pid).toBeGreaterThan(0)
    expect(workerStatus.connection?.pid).not.toBe(electronApp.process().pid)
    // Warm Main's guard before mount.create approves the path in the Worker.
    await window.evaluate(async root => {
      await window.opencoveApi.workspace.copyPath({ path: root })
    }, testWorkspacePath)

    await createLocalOnlyProjectViaWizard({
      window,
      projectName: 'Typed local root',
      localRootPath: projectRoot,
    })

    const pane = window.locator('.workspace-canvas .react-flow__pane')
    await expect(pane).toBeVisible()
    await expect(window.locator('[data-testid^="workspace-space-item-"]')).toHaveCount(0)
    await pane.click({ button: 'right', position: await findEmptyPanePoint(pane) })
    await window.getByTestId('workspace-context-new-terminal').click()

    let outcome = { terminals: 0, errors: [] as string[] }
    await expect
      .poll(async () => {
        outcome = {
          terminals: await window.locator('.terminal-node .xterm').count(),
          errors: await window.locator('.app-message--error').allTextContents(),
        }
        return outcome.terminals > 0 || outcome.errors.length > 0
      })
      .toBe(true)
    expect(outcome).toEqual({ terminals: 1, errors: [] })

    const nodeId = await window.locator('.react-flow__node').getAttribute('data-id')
    expect(nodeId).toBeTruthy()
    await expect
      .poll(() =>
        window.evaluate(
          id => window.__opencoveTerminalSelectionTestApi?.getRuntimeSessionId(id!) ?? null,
          nodeId,
        ),
      )
      .toBeTruthy()
  } finally {
    await electronApp.close()
    await removePathWithRetry(projectRoot)
  }
})
