import { expect, test } from '@playwright/test'
import {
  buildNodeEvalCommand,
  clearAndSeedWorkspace,
  createTestUserDataDir,
  launchApp,
  removePathWithRetry,
  seededWorkspaceId,
} from './workspace-canvas.helpers'
import type { CreateNodeResult } from '../../src/shared/contracts/dto/nodeControl'

function countOccurrences(value: string, token: string): number {
  return value.split(token).length - 1
}

test.describe('Recovery - terminal created outside a window', () => {
  // #919: the Worker owns a session-bound terminal's scrollback from the first commit. A terminal
  // that node.create made (what `opencove node create terminal` does) is never uploaded by a window
  // that mounted it late or not at all, so only the Worker's record can bring its output back.
  test('restores the output of a node.create terminal exactly once after a full restart', async () => {
    const userDataDir = await createTestUserDataDir()
    const token = `OPENCOVE_CLI_TERMINAL_${Date.now()}`

    try {
      const { electronApp, window } = await launchApp({
        windowMode: 'offscreen',
        userDataDir,
        cleanupUserDataDir: false,
      })

      let nodeId = ''
      try {
        await clearAndSeedWorkspace(window, [])
        const created = await window.evaluate(
          async payload =>
            await window.opencoveApi.controlSurface.invoke<CreateNodeResult>({
              kind: 'command',
              id: 'node.create',
              payload: {
                kind: 'terminal',
                projectId: payload.projectId,
                frame: { x: 160, y: 140, width: 520, height: 320 },
                data: { shell: payload.shell },
              },
            }),
          {
            projectId: seededWorkspaceId,
            shell: process.platform === 'win32' ? 'powershell.exe' : '/bin/sh',
          },
        )
        nodeId = created.node.id
        const sessionId = created.node.sessionId
        expect(sessionId, 'node.create must return the live session').toBeTruthy()

        const command = buildNodeEvalCommand(
          `process.stdout.write(${JSON.stringify(token)} + '\\n')`,
        )
        const accepted = await window.evaluate(
          async payload =>
            await window.opencoveApi.controlSurface.invoke<{ accepted: boolean }>({
              kind: 'command',
              id: 'session.writeNode',
              payload: {
                nodeId: payload.nodeId,
                sessionId: payload.sessionId,
                data: `${payload.command}\r`,
              },
            }),
          { nodeId, sessionId: sessionId!, command },
        )
        expect(accepted.accepted, 'session.writeNode must accept the live binding').toBe(true)

        // The Worker's checkpoint is the only durable copy that can hold this output.
        await expect
          .poll(
            async () =>
              countOccurrences(
                (await window.evaluate(
                  id => window.opencoveApi.persistence.readNodeScrollback({ nodeId: id }),
                  nodeId,
                )) ?? '',
                token,
              ),
            { timeout: 20_000, intervals: [100, 250, 500, 1_000] },
          )
          .toBeGreaterThanOrEqual(1)

        await electronApp.evaluate(({ app }) => app.quit()).catch(() => undefined)
      } finally {
        await electronApp.close()
      }

      const { electronApp: restartedApp, window: restartedWindow } = await launchApp({
        windowMode: 'offscreen',
        userDataDir,
        cleanupUserDataDir: true,
      })

      try {
        const restartedTerminal = restartedWindow.locator(`[data-id="${nodeId}"]`)
        await expect(restartedTerminal).toBeVisible({ timeout: 30_000 })
        await expect(restartedTerminal.locator('.terminal-node__terminal')).toHaveAttribute(
          'aria-busy',
          'false',
          { timeout: 30_000 },
        )
        await expect(restartedTerminal).toContainText(token)
        await expect
          .poll(async () =>
            countOccurrences(
              (await restartedWindow.evaluate(
                id => window.opencoveApi.persistence.readNodeScrollback({ nodeId: id }),
                nodeId,
              )) ?? '',
              token,
            ),
          )
          .toBe(1)
      } finally {
        await restartedApp.close()
      }
    } finally {
      await removePathWithRetry(userDataDir)
    }
  })
})
