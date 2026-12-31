import { expect, test } from '@playwright/test'
import { personCli, persistedSettings, withAgentRequest } from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'

test.setTimeout(120_000)

test('settings set defaultProvider accepts only providers that can be selected', async () => {
  await withAgentRequest({}, async ({ worker }) => {
    const before = await personCli(worker, ['settings', 'get', 'defaultProvider'])
    expect(before.status, before.stderr).toBe(0)
    expect(before.json()).toMatchObject({ value: 'claude-code' })

    const refused = await personCli(worker, ['settings', 'set', 'defaultProvider', 'gemini'])
    expect(refused.status, refused.stdout).toBe(2)
    expect(refused.error().message).toBe(
      'Invalid value for defaultProvider: "gemini". Allowed: one of claude-code, codex, opencode, pi, kimi, antigravity. Nothing was changed.',
    )
    const unchanged = await personCli(worker, ['settings', 'get', 'defaultProvider'])
    expect(unchanged.json()).toMatchObject({ value: 'claude-code' })
    expect((await persistedSettings(worker)).defaultProvider).toBe('claude-code')

    const accepted = await personCli(worker, ['settings', 'set', 'defaultProvider', 'codex'])
    expect(accepted.status, accepted.stderr).toBe(0)
    expect((await persistedSettings(worker)).defaultProvider).toBe('codex')
  })
})

const task = {
  id: 'task-login',
  kind: 'task' as const,
  title: 'Fix login',
  position: { x: 900, y: 600 },
  width: 300,
  height: 200,
  task: {
    requirement: 'Fix login',
    status: 'todo',
    priority: 'medium',
    tags: [],
    linkedAgentNodeId: null,
  },
}

async function taskData(worker: WorkerFixture) {
  const { node } = await worker.invoke<{ node: { data: Record<string, unknown> } }>(
    'node.get',
    { nodeId: task.id },
    'query',
  )
  return node.data
}

test('a status that keeps the link of a held task says that the link stayed', async () => {
  await withAgentRequest(
    { nodes: [task], mainNodeIds: [task.id] },
    async ({ worker, agent, cli }) => {
      const claimed = await cli.run(['task', 'claim', '--task', 'Fix login'])
      expect(claimed.status, claimed.stderr).toBe(0)
      expect(await taskData(worker)).toMatchObject({
        status: 'doing',
        linkedAgentNodeId: agent.nodeId,
      })
      const status = (value: string, ...more: string[]) =>
        personCli(worker, ['task', 'update', 'Fix login', '--status', value, ...more])
      const notice = `is ai_done and agent ${agent.nodeId} still holds it: the status changed, the link did not. To end the link: opencove task release --task ${task.id} --status ai_done`

      const preview = await status('ai_done', '--dry-run')
      expect(preview.status, preview.stderr).toBe(0)
      expect(preview.stderr).not.toContain('still holds it')
      expect(await taskData(worker)).toMatchObject({ status: 'doing' })

      const handedIn = await status('ai_done')
      expect(handedIn.status, handedIn.stderr).toBe(0)
      expect(handedIn.stderr).toContain(notice)
      expect(await taskData(worker)).toMatchObject({
        status: 'ai_done',
        linkedAgentNodeId: agent.nodeId,
      })

      const reopened = await status('doing')
      expect(reopened.status, reopened.stderr).toBe(0)
      expect(await taskData(worker)).toMatchObject({ status: 'doing' })
      const quiet = await status('ai_done', '-q')
      expect(quiet.status, quiet.stderr).toBe(0)
      expect(quiet.stderr).not.toContain('still holds it')
      expect(await taskData(worker)).toMatchObject({
        status: 'ai_done',
        linkedAgentNodeId: agent.nodeId,
      })

      // "done" ends the link in the same write, so there is nothing left to say.
      const done = await personCli(worker, ['task', 'done', 'Fix login'])
      expect(done.status, done.stderr).toBe(0)
      expect(done.stderr).not.toContain('still holds it')
      expect(await taskData(worker)).toMatchObject({ status: 'done', linkedAgentNodeId: null })
    },
  )
})
