import { expect, test } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp } from './workspace-canvas.helpers'

const providerCases = [
  { provider: 'codex' as const, model: 'gpt-5.2-codex', hookInstallFailure: false },
  { provider: 'claude-code' as const, model: 'claude-sonnet-4-5', hookInstallFailure: false },
  // The E2E profile's default: the hook install fails, the session file is the only evidence, and
  // the Worker decides unknown. The label must still follow the file back to Standby (#795).
  { provider: 'claude-code' as const, model: 'claude-sonnet-4-5', hookInstallFailure: true },
]

for (const providerCase of providerCases) {
  test.describe(`Workspace Canvas - Agent Status Submit (${providerCase.provider}${
    providerCase.hookInstallFailure ? ', hook install failed' : ''
  })`, () => {
    test('switches to working immediately after submit on Windows', async () => {
      const { electronApp, window } = await launchApp({
        windowMode: 'offscreen',
        env: {
          OPENCOVE_TEST_ENABLE_SESSION_STATE_WATCHER: '1',
          OPENCOVE_TEST_CLAUDE_HOOK_INSTALL_FAILURE: providerCase.hookInstallFailure ? '1' : '0',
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
