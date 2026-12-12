import { expect, test } from '@playwright/test'
import { SELECTABLE_AGENT_PROVIDERS } from '../../../src/shared/contracts/agentProviderSelection'
import { listNodes, nodeByTitle, withAgentRequest } from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'

test.setTimeout(120_000)

const task = (id: string, title: string) => ({
  id,
  kind: 'task' as const,
  title,
  position: { x: 800, y: 300 },
  width: 300,
  height: 200,
  task: {
    requirement: `${title} the login page`,
    status: 'todo',
    priority: 'medium',
    tags: [],
    linkedAgentNodeId: null,
  },
})

const workspace = { nodes: [task('task-build', 'Build')], mainNodeIds: ['task-build'] }

const agentIds = async (worker: WorkerFixture) =>
  (await listNodes(worker))
    .filter(node => node.kind === 'agent')
    .map(node => node.id)
    .toSorted()

test('"Run that task with Gemini" starts nothing: the CLI never swaps a provider it cannot start for another', async () => {
  await withAgentRequest(workspace, async ({ worker, cli }) => {
    const before = await agentIds(worker)

    const run = await cli.run(['task', 'run', '--task', 'Build', '--provider', 'gemini'])
    expect(run.status).toBe(2)
    expect(run.error().message).toContain('gemini')
    for (const provider of SELECTABLE_AGENT_PROVIDERS) {
      expect(run.error().message).toContain(provider)
    }
    const create = await cli.run([
      'node',
      'create',
      'agent',
      '--provider',
      'gemini',
      '--prompt',
      'Say hi',
    ])
    expect(create.status).toBe(2)
    expect(create.error().message).toContain('gemini')

    expect(await agentIds(worker)).toEqual(before)
    expect(await nodeByTitle(worker, 'Build')).toMatchObject({
      data: { status: 'todo', linkedAgentNodeId: null },
    })
  })
})

for (const [name, settings, provider] of [
  ['named with --provider', {}, ['--provider', 'opencode']],
  ['the default in Settings', { defaultProvider: 'opencode' }, []],
] as const) {
  test(`--wait is refused before anything starts when the provider reports no turns (${name})`, async () => {
    await withAgentRequest({ ...workspace, settings }, async ({ worker, cli }) => {
      const before = await agentIds(worker)

      const run = await cli.run(['task', 'run', '--task', 'Build', ...provider, '--wait'])
      expect(run.status).toBe(1)
      expect(run.error()).toMatchObject({
        code: 'agent.wait_unsupported',
        details: { reason: 'provider_unsupported', provider: 'opencode' },
      })
      expect(run.error().message).toContain('Nothing was started.')
      // The way on is the same request without the wait.
      expect(run.error().next[0]).toContain('task run')
      expect(run.error().next[0]).not.toContain('--wait')

      const create = await cli.run([
        'node',
        'create',
        'agent',
        ...provider,
        '--prompt',
        'Say hi',
        '--wait',
      ])
      expect(create.status).toBe(1)
      expect(create.error()).toMatchObject({ code: 'agent.wait_unsupported' })
      expect(create.error().message).toContain('Nothing was started.')

      expect(await agentIds(worker)).toEqual(before)
      expect(await nodeByTitle(worker, 'Build')).toMatchObject({
        data: { status: 'todo', linkedAgentNodeId: null },
      })
    })
  })
}
