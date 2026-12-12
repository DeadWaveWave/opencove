import { expect, test } from '@playwright/test'
import {
  MAIN,
  argvOfNext,
  personCli,
  rect,
  startAgent,
  withAgentRequest,
} from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'

test.setTimeout(120_000)

const task = (id: string, title: string, x: number) => ({
  id,
  kind: 'task' as const,
  title,
  position: { x, y: 600 },
  width: 300,
  height: 200,
  task: {
    requirement: title,
    status: 'todo',
    priority: 'medium',
    tags: [],
    linkedAgentNodeId: null,
  },
})

async function taskData(worker: WorkerFixture, nodeId: string) {
  const { node } = await worker.invoke<{ node: { data: Record<string, unknown> } }>(
    'node.get',
    { nodeId },
    'query',
  )
  return node.data
}

test('"Hand that task to Helper": an Operator-level agent claims and releases for a peer; a Collaborator hears why not', async () => {
  await withAgentRequest(
    { nodes: [task('task-deps', 'Update deps', 900)], mainNodeIds: ['task-deps'] },
    async ({ worker, cli }) => {
      // Helper was started by the person, not by Builder's creation tree.
      const helper = await startAgent(worker, {
        title: 'Helper',
        spaceId: MAIN,
        frame: rect(1300, 40, 600, 400),
      })

      const claimed = await cli.run(['task', 'claim', '--task', 'Update deps', '--agent', 'Helper'])
      expect(claimed.status, claimed.stderr).toBe(0)
      // The claim sets the task to doing, and Helper is not told: the result and stderr say so.
      expect(claimed.json()).toMatchObject({
        changed: true,
        status: { from: 'todo', to: 'doing' },
        notified: false,
      })
      expect(claimed.stderr).toContain('"Helper" was not told.')
      expect(await taskData(worker, 'task-deps')).toMatchObject({
        status: 'doing',
        linkedAgentNodeId: helper.nodeId,
      })
      const released = await cli.run(['task', 'release', '--task', 'Update deps'])
      expect(released.status, released.stderr).toBe(0)
      expect(released.json()).toMatchObject({ status: { from: 'doing', to: 'todo' } })
      expect(await taskData(worker, 'task-deps')).toMatchObject({
        status: 'todo',
        linkedAgentNodeId: null,
      })

      const lowered = await personCli(worker, [
        'settings',
        'set',
        'agentControlLevel',
        'collaborator',
      ])
      expect(lowered.status, lowered.stderr).toBe(0)
      const refused = await cli.run(['task', 'claim', '--task', 'Update deps', '--agent', 'Helper'])
      expect(refused.status).toBe(4)
      expect(refused.error()).toMatchObject({
        code: 'common.forbidden',
        details: { reason: 'agent_identity_mismatch' },
      })
      expect(refused.error().message).toContain('Operator agent control level')
      expect(refused.error().message).toContain('that agent can also claim it itself')
      expect(refused.error().message).toMatch(/Nothing was changed\.$/)
      expect(await taskData(worker, 'task-deps')).toMatchObject({ linkedAgentNodeId: null })
    },
  )
})

test('"Take the task in Review": the refusal names both Spaces and its next commands make the claim', async () => {
  await withAgentRequest(
    { nodes: [task('task-review', 'Review deps', 2500)], reviewNodeIds: ['task-review'] },
    async ({ worker, cli }) => {
      const refused = await cli.run(['task', 'claim', '--task', 'task-review'])
      expect(refused.status).toBe(2)
      expect(refused.error()).toMatchObject({
        code: 'common.invalid_input',
        message:
          'Task "Review deps" is in Space "Review"; agent "Builder" is in Space "Main". An agent claims tasks in its own Space. Moving the task changes the person\'s canvas. Nothing was changed.',
        details: { reason: 'different_space', agent: { space: { id: MAIN, name: 'Main' } } },
        next: [
          `opencove node move --node task-review --to ${MAIN}`,
          'opencove task claim --task task-review',
        ],
      })
      expect(await taskData(worker, 'task-review')).toMatchObject({ status: 'todo' })
      for (const command of refused.error().next as string[]) {
        // eslint-disable-next-line no-await-in-loop -- The commands run in the order given.
        const ran = await cli.run(argvOfNext(command))
        expect(ran.status, ran.stderr).toBe(0)
      }
      expect(await taskData(worker, 'task-review')).toMatchObject({ status: 'doing' })
    },
  )
})
