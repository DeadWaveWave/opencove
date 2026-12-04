import { expect, test } from '@playwright/test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createTestUserDataDir, launchApp, seedWorkspaceState } from './workspace-canvas.helpers'
import { expectBodyFillsWindowUnderTitleBar } from './terminal-notice-stack.helpers'

// #427: a state write (restore, sync, script) introduces a project folder the Worker has not
// approved. The write approves it before the terminals are prepared, so they start with no
// reload and never show the approval prompt; a terminal whose own folder is truly unapproved says
// so, names the folder, and starts once Approve folder is clicked.

// Installed before every navigation, the seed's reload included: it records whether the approval
// prompt (or any recovery notice) was ever drawn, which a later poll could miss.
const RECORD_PROMPT = `(() => {
  window.__approvalPromptSeen = false
  const start = () =>
    new MutationObserver(() => {
      if (document.querySelector('.terminal-node__recovery-issue')) {
        window.__approvalPromptSeen = true
      }
    }).observe(document.documentElement, { childList: true, subtree: true })
  if (document.documentElement) {
    start()
  } else {
    document.addEventListener('DOMContentLoaded', start)
  }
})()`

function terminal(id: string, directory: string, index: number) {
  return {
    id,
    title: id,
    position: { x: 100 + index * 560, y: 120 },
    width: 520,
    height: 360,
    kind: 'terminal' as const,
    status: null,
    executionDirectory: directory,
    expectedDirectory: directory,
  }
}

test.describe('Recovery - terminals in a folder introduced by a state write', () => {
  test('start without a reload when the folder was never approved', async () => {
    test.setTimeout(60_000)
    const userDataDir = await createTestUserDataDir()
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'opencove-unapproved-root-')))
    const { electronApp, window } = await launchApp({
      windowMode: 'offscreen',
      userDataDir,
      cleanupUserDataDir: true,
    })

    try {
      await window.addInitScript(RECORD_PROMPT)
      await seedWorkspaceState(window, {
        activeWorkspaceId: 'workspace-unapproved-root',
        workspaces: [
          {
            id: 'workspace-unapproved-root',
            name: 'Unapproved root',
            path: root,
            nodes: [terminal('terminal-a', root, 0), terminal('terminal-b', root, 1)],
            spaces: [],
            activeSpaceId: null,
          },
        ],
      })

      await expect
        .poll(
          async () =>
            await window.evaluate(
              () => window.__opencoveTerminalSelectionTestApi?.getRegisteredNodeIds().length ?? 0,
            ),
          { timeout: 5_000, intervals: [100, 250, 500] },
        )
        .toBe(2)
      expect(
        await window.evaluate(
          () => (window as unknown as { __approvalPromptSeen?: boolean }).__approvalPromptSeen,
        ),
      ).toBe(false)
    } finally {
      await electronApp.close().catch(() => undefined)
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  test('names a folder that is truly unapproved and starts the terminal when it is approved', async () => {
    test.setTimeout(60_000)
    const userDataDir = await createTestUserDataDir()
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'opencove-approved-root-')))
    // Neither a workspace root nor a Space directory, so the state write does not approve it.
    const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), 'opencove-own-folder-')))
    const { electronApp, window } = await launchApp({
      windowMode: 'offscreen',
      userDataDir,
      cleanupUserDataDir: true,
    })

    try {
      await seedWorkspaceState(window, {
        activeWorkspaceId: 'workspace-own-folder',
        workspaces: [
          {
            id: 'workspace-own-folder',
            name: 'Own folder',
            path: root,
            nodes: [terminal('terminal-own', folder, 0)],
            spaces: [],
            activeSpaceId: null,
          },
        ],
      })

      const prompt = window.locator('.terminal-node__recovery-issue')
      await expect(prompt).toContainText(folder, { timeout: 15_000 })
      expect(
        await window.evaluate(
          () => window.__opencoveTerminalSelectionTestApi?.getRegisteredNodeIds().length ?? 0,
        ),
      ).toBe(0)

      // The prompt floats over the terminal: the body still fills the window under the title bar.
      await expectBodyFillsWindowUnderTitleBar(window.locator('.terminal-node').first())

      await prompt.getByRole('button', { name: /approve folder/i }).click()

      await expect
        .poll(
          async () =>
            await window.evaluate(
              () => window.__opencoveTerminalSelectionTestApi?.getRegisteredNodeIds().length ?? 0,
            ),
          { timeout: 10_000, intervals: [100, 250, 500] },
        )
        .toBe(1)
      await expect(prompt).toHaveCount(0)
    } finally {
      await electronApp.close().catch(() => undefined)
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
      await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
