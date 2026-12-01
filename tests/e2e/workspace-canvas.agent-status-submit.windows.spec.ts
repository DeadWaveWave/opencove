import { expect, test } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp } from './workspace-canvas.helpers'

// Both run under the E2E profile's default, where the Claude hook install fails: the session file is
// the only evidence and the Worker decides unknown, so the Claude Code case checks that the label
// still follows the file back to Standby (#795). The working-hook path on Windows is covered by
// agent-hook-relay.windows.spec.ts, and the label delivery by agentRunStateLegacyLabel.spec.ts.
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
