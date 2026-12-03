import { expect, test } from '@playwright/test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createTestUserDataDir, launchApp, seedWorkspaceState } from './workspace-canvas.helpers'

// #427: a state write (restore, sync, script) introduces a project folder the Worker has not
// approved. Terminals in it start without a reload instead of staying blank.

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
    } finally {
      await electronApp.close().catch(() => undefined)
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
