import path from 'node:path'
import { expect, test } from '@playwright/test'
import {
  clearAndSeedWorkspace,
  createTestUserDataDir,
  launchApp,
  testWorkspacePath,
} from './workspace-canvas.helpers'
import {
  installPtySessionCapture,
  resolveFirstAgentSessionId,
  writeToPty,
} from './workspace-canvas.agent-status-watcher.helpers'

const CONVERSATION_ID = '3a7c9e1f-5b2d-4c6e-8f0a-1b3d5e7f9a2c'

test.describe('Workspace Canvas - Agent Status Watcher (Antigravity)', () => {
  test('follows the OSC 7501 reports agy writes to its own terminal', async () => {
    const userDataDir = await createTestUserDataDir()
    const { electronApp, window } = await launchApp({
      windowMode: 'offscreen',
      userDataDir,
      env: {
        OPENCOVE_TEST_USE_REAL_AGENTS: '0',
        OPENCOVE_TEST_ENABLE_SESSION_STATE_WATCHER: '1',
        OPENCOVE_TEST_AGENT_SESSION_SCENARIO: 'antigravity-program-status',
        OPENCOVE_TEST_AGENT_STUB_SCRIPT: path.resolve(
          'tests/e2e/fixtures/antigravity-program-status.mjs',
        ),
      },
    })

    try {
      await installPtySessionCapture(window)
      await clearAndSeedWorkspace(window, [
        {
          id: 'agent-antigravity',
          title: 'agy · existing conversation',
          position: { x: 320, y: 220 },
          width: 520,
          height: 320,
          kind: 'agent',
          status: 'standby',
          startedAt: new Date().toISOString(),
          agent: {
            provider: 'antigravity',
            prompt: '',
            model: null,
            effectiveModel: null,
            launchMode: 'resume',
            resumeSessionId: CONVERSATION_ID,
            resumeSessionIdVerified: true,
            executionDirectory: testWorkspacePath,
            expectedDirectory: testWorkspacePath,
            directoryMode: 'workspace',
            customDirectory: null,
            shouldCreateDirectory: false,
            taskId: null,
          },
        },
      ])

      const agentNode = window.locator('.terminal-node').first()
      const nodeStatus = agentNode.locator('.terminal-node__status')
      await expect(agentNode).toContainText('AGY_STUB_READY', { timeout: 20_000 })
      await expect(nodeStatus).toHaveText('Standby')
      await expect.poll(async () => await resolveFirstAgentSessionId(window)).not.toBeNull()
      const sessionId = (await resolveFirstAgentSessionId(window))!
      const send = async (line: string) => {
        await writeToPty(window, { sessionId, data: `${line}\r` })
        await expect(agentNode).toContainText(`REPORTED ${line}`)
      }

      // Another program's report in the same terminal cannot speak for agy.
      await send('noise')
      await window.waitForTimeout(500)
      await expect(nodeStatus).toHaveText('Standby')

      await send('work')
      await expect(nodeStatus).toHaveText('Working', { timeout: 15_000 })

      await send('ask')
      await expect(nodeStatus).toHaveText(/^Needs /u, { timeout: 15_000 })

      await send('done')
      await expect(nodeStatus).toHaveText('Standby', { timeout: 15_000 })
    } finally {
      await electronApp.close()
    }
  })
})
