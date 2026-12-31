import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, removePathWithRetry, seedWorkspaceState } from './workspace-canvas.helpers'
import {
  createLineageAgent,
  establishLineageAgentReady,
  grantedAgentCli,
  writeLineageAgentStub,
} from './cli.agent-lineage.helpers'

const projectId = 'notice-project'
const TEXT = 'Agents on your canvas can change anything in OpenCove, in every project (Operator).'

async function writeSetting(page: Page, key: string, value: unknown) {
  await page.evaluate(
    async payload =>
      window.opencoveApi.controlSurface.invoke({ kind: 'command', id: 'settings.set', payload }),
    { key, value },
  )
}

async function expectLevel(root: string, nodeId: string, level: string) {
  const whoami = await grantedAgentCli(root, nodeId, ['whoami', '--fields', 'controlLevel'])
  expect(whoami.code, whoami.stderr).toBe(0)
  expect(JSON.parse(whoami.stdout)).toEqual({ controlLevel: level })
}

// #948: the level is the person's decision, so nothing an agent runs may answer for the person.
test('asks once what agents may change, and only the person answers', async () => {
  test.setTimeout(240_000)
  const root = await mkdtemp(join(tmpdir(), 'opencove-access-notice-'))
  let app: ElectronApplication | undefined
  try {
    const workspace = join(root, 'project')
    await mkdir(workspace)
    const stub = await writeLineageAgentStub(root)
    const start = async () => {
      const launched = await launchApp({
        userDataDir: join(root, 'profile'),
        cleanupUserDataDir: false,
        env: {
          OPENCOVE_TEST_WORKSPACE: workspace,
          OPENCOVE_TEST_AGENT_ACCESS_NOTICE: '1',
          OPENCOVE_TEST_USE_REAL_AGENTS: '0',
          OPENCOVE_TEST_ENABLE_SESSION_STATE_WATCHER: '1',
          OPENCOVE_TEST_AGENT_STUB_SCRIPT: stub,
          OPENCOVE_TEST_AGENT_SESSION_SCENARIO: 'claude-prompt-strict',
          OPENCOVE_TEST_CLAUDE_HOOK_INSTALL_FAILURE: '0',
          OPENCOVE_E2E_DISABLE_CRASH_FALLBACK: '1',
          CLAUDE_CONFIG_DIR: join(root, 'claude'),
          CODEX_HOME: join(root, 'codex'),
        },
      })
      app = launched.electronApp
      return launched.window
    }
    let page = await start()
    await seedWorkspaceState(page, {
      activeWorkspaceId: projectId,
      settings: { agentFullAccess: false, language: 'en' },
      workspaces: [
        {
          id: projectId,
          name: 'Notice',
          path: workspace,
          activeSpaceId: null,
          nodes: [],
          spaces: [],
        },
      ],
    })
    const notice = page.getByTestId('agent-access-notice')
    const canvas = page.locator('.workspace-main')
    await expect(canvas).toBeVisible()
    await expect(notice).toHaveCount(0)

    // The first agent runs: the question gets a row of its own and covers nothing of the canvas.
    const agent = (await createLineageAgent(page, projectId)).node
    await expect(notice).toContainText(TEXT)
    const row = (await notice.boundingBox())!
    await expect
      .poll(async () => {
        const box = (await canvas.boundingBox())!
        return box.y + box.height
      })
      .toBeLessThanOrEqual(row.y + 1)
    await establishLineageAgentReady(page, agent)

    // The agent has everything an Operator has, and nothing of it reaches the question.
    await expectLevel(root, agent.id, 'operator')
    const cli = (...args: string[]) => grantedAgentCli(root, agent.id, args)
    const operations = await cli('api', 'ops', '--fields', 'id')
    expect(operations.code, operations.stderr).toBe(0)
    expect(operations.stdout).toContain('settings.set')
    expect(operations.stdout).not.toMatch(/notice/i)
    const settings = await cli('settings', 'list', '--fields', 'key')
    expect(settings.code, settings.stderr).toBe(0)
    expect(settings.stdout).toContain('agentControlLevel')
    expect(settings.stdout).not.toMatch(/notice/i)
    for (const key of ['agentAccessNotice', 'opencove:agent-access-notice:v1']) {
      // eslint-disable-next-line no-await-in-loop
      const written = await cli('settings', 'set', key, 'answered')
      expect(written.code, written.stdout + written.stderr).toBe(2)
    }
    // It may write the level, the one it has included: that is no answer.
    const kept = await cli('settings', 'set', 'agentControlLevel', 'operator')
    expect(kept.code, kept.stderr).toBe(0)
    await expect(notice).toBeVisible()
    const lowered = await cli('settings', 'set', 'agentControlLevel', 'collaborator')
    expect(lowered.code, lowered.stderr).toBe(0)
    await expect(notice).toHaveCount(0)
    await writeSetting(page, 'agentControlLevel', 'operator')
    await expect(notice).toBeVisible()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(notice).toBeVisible()

    // Settings opens at the permissions; looking is no answer, and the choice is the person's.
    await notice.getByRole('button', { name: 'Open settings' }).click()
    await expect(page.getByTestId('settings-agent-control-level-trigger')).toBeInViewport()
    await expect(notice).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-agent-control-level-trigger')).toHaveCount(0)

    await notice.getByRole('button', { name: 'Use Collaborator' }).click()
    await expect(notice).toHaveCount(0)
    await expect(async () => expectLevel(root, agent.id, 'collaborator')).toPass({
      timeout: 20_000,
    })

    // Answered for good: neither the next start nor the Operator level asks again.
    await app!.close()
    page = await start()
    await expect(page.locator(`[data-id="${agent.id}"] .terminal-node`)).toBeVisible()
    await writeSetting(page, 'agentControlLevel', 'operator')
    const again = (await createLineageAgent(page, projectId)).node
    await establishLineageAgentReady(page, again)
    await expectLevel(root, again.id, 'operator')
    await expect(page.getByTestId('agent-access-notice')).toHaveCount(0)
  } finally {
    try {
      await app?.close()
    } finally {
      await removePathWithRetry(root)
    }
  }
})
