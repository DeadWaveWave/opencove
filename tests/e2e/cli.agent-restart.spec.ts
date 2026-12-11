import { expect, test, type ElectronApplication } from '@playwright/test'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchApp, removePathWithRetry, seedWorkspaceState } from './workspace-canvas.helpers'
import {
  createLineageAgent,
  establishLineageAgentReady,
  grantedAgentCli,
  writeLineageAgentStub,
} from './cli.agent-lineage.helpers'
import type { CreateNodeResult, GetNodeResult } from '../../src/shared/contracts/dto/nodeControl'

const projectId = 'restart-project'
const spaceId = 'restart-space'

/** Wraps the lineage stub so every provider launch appends its session to <nodeId>.launches. */
async function writeCountingStub(root: string): Promise<string> {
  const lineage = await writeLineageAgentStub(root)
  const path = join(root, 'counting-agent.mjs')
  await writeFile(
    path,
    `
import { appendFile } from 'node:fs/promises'
await appendFile(${JSON.stringify(root)} + '/' + process.env.OPENCOVE_NODE_ID + '.launches', process.env.OPENCOVE_SESSION_ID + '\\n')
await import(${JSON.stringify(pathToFileURL(lineage).href)})
`,
  )
  return path
}

async function launches(root: string, nodeId: string): Promise<string[]> {
  try {
    return (await readFile(join(root, `${nodeId}.launches`), 'utf8')).trim().split('\n')
  } catch {
    return []
  }
}

test('agent restart rebinds a child agent to a new session exactly once and it keeps working', async () => {
  test.setTimeout(240_000)
  const root = await mkdtemp(join(tmpdir(), 'opencove-cli-restart-'))
  let app: ElectronApplication | undefined
  try {
    const workspace = join(root, 'project')
    await mkdir(workspace)
    const stub = await writeCountingStub(root)
    const launched = await launchApp({
      userDataDir: join(root, 'profile'),
      cleanupUserDataDir: false,
      env: {
        OPENCOVE_TEST_WORKSPACE: workspace,
        OPENCOVE_WORKER_CLIENT: '0',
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
    const page = launched.window
    await seedWorkspaceState(page, {
      activeWorkspaceId: projectId,
      settings: { agentFullAccess: false, language: 'en' },
      workspaces: [
        {
          id: projectId,
          name: 'Restart',
          path: workspace,
          activeSpaceId: spaceId,
          nodes: [],
          spaces: [
            { id: spaceId, name: 'Main', directoryPath: workspace, nodeIds: [], rect: null },
          ],
        },
      ],
    })
    const lead = (await createLineageAgent(page, projectId)).node
    await establishLineageAgentReady(page, lead)
    const created = await grantedAgentCli(root, lead.id, [
      'node',
      'create',
      'agent',
      '--space',
      spaceId,
      '--provider',
      'claude-code',
      '--title',
      'Worker',
      '--full-access',
      'false',
    ])
    expect(created.code, created.stderr).toBe(0)
    const worker = (JSON.parse(created.stdout) as CreateNodeResult).node
    expect(worker.sessionId).toBeTruthy()
    await establishLineageAgentReady(page, worker)
    expect(await launches(root, worker.id)).toEqual([worker.sessionId])

    // An agent restarting itself would end the turn that asked: refused, nothing relaunched.
    const self = await grantedAgentCli(root, lead.id, ['agent', 'restart', '--node', '@self'])
    expect(self.code, self.stderr).toBe(2)
    expect(self.stderr).toContain('including_self_required')
    expect(self.stderr).toContain('--including-self')

    const restarted = await grantedAgentCli(root, lead.id, [
      'agent',
      'restart',
      '--node',
      'Worker',
      '--timeout',
      '40s',
    ])
    expect(restarted.code, restarted.stderr).toBe(0)
    const result = JSON.parse(restarted.stdout) as {
      changed: boolean
      nodeId: string
      previousSessionId: string
      sessionId: string
    }
    expect(result).toMatchObject({
      changed: true,
      nodeId: worker.id,
      previousSessionId: worker.sessionId,
      warnings: [],
    })
    expect(result.sessionId).toBeTruthy()
    expect(result.sessionId).not.toBe(worker.sessionId)

    // agent restart returned after the window reported the reload's outcome, so the Worker's
    // request is settled and no second window can be granted it. The stub records its launch
    // when its process starts, which can trail the session binding slightly.
    await expect.poll(() => launches(root, worker.id)).toEqual([worker.sessionId, result.sessionId])
    expect(await launches(root, lead.id)).toEqual([lead.sessionId])
    const bound = await page.evaluate(
      async nodeId =>
        window.opencoveApi.controlSurface.invoke<GetNodeResult>({
          kind: 'query',
          id: 'node.get',
          payload: { nodeId },
        }),
      worker.id,
    )
    expect(bound.node.sessionId).toBe(result.sessionId)

    // The restarted agent keeps working: a prompt from the CLI gets a reply on the new session.
    await establishLineageAgentReady(page, { id: worker.id, sessionId: result.sessionId })
    const prompted = await grantedAgentCli(root, lead.id, [
      'agent',
      'prompt',
      '--node',
      worker.id,
      '--text',
      'Review the change again',
      '--wait',
      '--read',
      '--timeout',
      '20s',
    ])
    expect(prompted.code, prompted.stderr).toBe(0)
    expect(JSON.parse(prompted.stdout)).toMatchObject({
      nodeId: worker.id,
      sessionId: result.sessionId,
      outcome: 'completed',
      reply: { message: expect.stringMatching(/^Strict reply \d+$/) },
    })
    // Still exactly one relaunch after the prompt round trip.
    expect(await launches(root, worker.id)).toEqual([worker.sessionId, result.sessionId])
  } finally {
    try {
      await app?.close()
    } finally {
      await removePathWithRetry(root)
    }
  }
})
