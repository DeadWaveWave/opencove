import { expect, test } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp } from './workspace-canvas.helpers'

const providerCases = [
  { provider: 'codex' as const, model: 'gpt-5.2-codex' },
  { provider: 'claude-code' as const, model: 'claude-sonnet-4-5' },
]

for (const providerCase of providerCases) {
  test.describe(`Workspace Canvas - Agent Status Submit (${providerCase.provider})`, () => {
    test('switches to working immediately after submit on Windows', async () => {
      const { electronApp, window } = await launchApp({
        windowMode: 'offscreen',
        env: {
          OPENCOVE_TEST_ENABLE_SESSION_STATE_WATCHER: '1',
          // The E2E default simulates a failed Claude Code hook install: the run state is then
          // degraded (unknown), and the legacy Working label never returns to Standby from a
          // transcript alone (I3 in docs/agent/RUN_STATE.md). A real install keeps the transcript
          // as the fallback until the first hook arrives.
          OPENCOVE_TEST_CLAUDE_HOOK_INSTALL_FAILURE: '0',
          OPENCOVE_TEST_AGENT_SESSION_SCENARIO: 'jsonl-stdin-submit-delayed-turn',
        },
      })

      try {
        await clearAndSeedWorkspace(window, [], {
          settings: {
            defaultProvider: providerCase.provider,
            customModelEnabledByProvider: {
              'claude-code': providerCase.provider === 'claude-code',
              codex: providerCase.provider === 'codex',
            },
            customModelByProvider: {
              'claude-code': providerCase.provider === 'claude-code' ? providerCase.model : '',
              codex: providerCase.provider === 'codex' ? providerCase.model : '',
            },
            customModelOptionsByProvider: {
              'claude-code': providerCase.provider === 'claude-code' ? [providerCase.model] : [],
              codex: providerCase.provider === 'codex' ? [providerCase.model] : [],
            },
          },
        })

        const pane = window.locator('.workspace-canvas .react-flow__pane')
        await expect(pane).toBeVisible()
        await pane.click({ button: 'right', position: { x: 320, y: 220 } })

        const runButton = window.locator('[data-testid="workspace-context-run-default-agent"]')
        await expect(runButton).toBeVisible()
        await runButton.click()

        const agentNode = window.locator('.terminal-node').first()
        const nodeStatus = agentNode.locator('.terminal-node__status')

        await expect(agentNode).toBeVisible()
        await expect(nodeStatus).toHaveText('Standby')

        const xterm = agentNode.locator('.xterm')
        await xterm.click()
        await expect(agentNode.locator('.xterm-helper-textarea')).toBeFocused()
        await window.keyboard.press('Enter')

        await expect(nodeStatus).toHaveText('Working', { timeout: 1000 })
        await expect(nodeStatus).toHaveText('Standby', { timeout: 15000 })
      } finally {
        await electronApp.close()
      }
    })
  })
}
