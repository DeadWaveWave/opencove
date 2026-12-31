import { expect, test } from '@playwright/test'
import {
  argvOfNext,
  callerForNode,
  MAIN,
  personCli,
  projectId,
  rect,
  startAgent,
  withAgentRequest,
  type CliCaller,
} from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'
import { terminalCommand } from './terminal'

// Who may take a held task out of "doing" (#949): the built CLI, a real Worker, and two agents
// that a person started, each with the session grant its own process holds.

test.setTimeout(120_000)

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

async function nodeData(worker: WorkerFixture, nodeId: string) {
  const { node } = await worker.invoke<{ node: { data: Record<string, unknown> } }>(
    'node.get',
    { nodeId },
    'query',
  )
  return node.data
}

async function withHeldTask(
  level: 'operator' | 'collaborator',
  run: (context: { worker: WorkerFixture; holder: CliCaller; other: CliCaller }) => Promise<void>,
) {
  await withAgentRequest(
    { nodes: [task], mainNodeIds: [task.id], settings: { agentControlLevel: level } },
    async ({ worker, cli: holder }) => {
      const reviewer = await startAgent(worker, {
        title: 'Reviewer',
        spaceId: MAIN,
        frame: rect(1250, 40, 700, 500),
      })
      const claimed = await holder.run(['task', 'claim', '--task', 'Fix login'])
      expect(claimed.status, claimed.stderr).toBe(0)
      await run({ worker, holder, other: await callerForNode(worker, reviewer.nodeId) })
    },
  )
}

/** The three ways to write a status, and the preview of one. */
const WRITES = [
  ['task', 'done', 'Fix login'],
  ['task', 'done', 'Fix login', '--dry-run'],
  ['task', 'update', 'Fix login', '--status', 'ai_done'],
  ['node', 'update', '--node', 'Fix login', '--status', 'todo', '--title', 'Renamed'],
]

test('a Collaborator does not finish the task of an agent it did not start', async () => {
  await withHeldTask('collaborator', async ({ worker, holder, other }) => {
    for (const args of WRITES) {
      // eslint-disable-next-line no-await-in-loop
      const refused = await other.run(args)
      expect(refused.status, refused.stdout + refused.stderr).toBe(4)
      expect(refused.stdout).toBe('')
      expect(refused.error()).toMatchObject({
        code: 'common.forbidden',
        retryable: false,
        details: {
          reason: 'not_current_holder',
          holder: { nodeId: holder.nodeId, title: 'Builder' },
        },
      })
      expect(refused.error().message).toContain(`held by agent "Builder" (${holder.nodeId})`)
      expect(refused.error().message).toMatch(/Nothing was changed\.$/)
    }
    expect(await nodeData(worker, task.id)).toMatchObject({
      status: 'doing',
      linkedAgentNodeId: holder.nodeId,
    })

    // The holder does it itself: ai_done keeps the link, and anyone may accept the handed-in work.
    const handedIn = await holder.run(['task', 'update', 'Fix login', '--status', 'ai_done'])
    expect(handedIn.status, handedIn.stderr).toBe(0)
    expect(await nodeData(worker, task.id)).toMatchObject({
      status: 'ai_done',
      linkedAgentNodeId: holder.nodeId,
    })
    const accepted = await other.run(['task', 'done', 'Fix login'])
    expect(accepted.status, accepted.stderr).toBe(0)
    expect(accepted.json().previous.data).toMatchObject({ linkedAgentNodeId: holder.nodeId })
    expect(await nodeData(worker, task.id)).toMatchObject({
      status: 'done',
      linkedAgentNodeId: null,
    })
  })
})

test('an Operator is stopped with the holder and the step that does it on purpose', async () => {
  await withHeldTask('operator', async ({ worker, holder, other }) => {
    for (const args of WRITES) {
      const status = args[1] === 'done' ? 'done' : args[args.indexOf('--status') + 1]
      // eslint-disable-next-line no-await-in-loop
      const stopped = await other.run(args)
      expect(stopped.status, stopped.stdout + stopped.stderr).toBe(1)
      expect(stopped.error()).toMatchObject({
        code: 'task.already_claimed',
        details: {
          taskNodeId: task.id,
          holder: { nodeId: holder.nodeId, title: 'Builder' },
        },
      })
      expect(stopped.error().message).toContain(`held by agent "Builder" (${holder.nodeId})`)
      if (!args.includes('--dry-run')) {
        expect(stopped.error().next).toEqual([
          `opencove task release --task ${task.id} --status ${status}`,
        ])
      }
    }
    expect(await nodeData(worker, task.id)).toMatchObject({
      status: 'doing',
      linkedAgentNodeId: holder.nodeId,
    })

    const stopped = await other.run(['task', 'done', 'Fix login'])
    const released = await other.run(argvOfNext(stopped.error().next[0]))
    expect(released.status, released.stderr).toBe(0)
    expect(await nodeData(worker, task.id)).toMatchObject({
      status: 'done',
      linkedAgentNodeId: null,
    })
  })
})

test('done releases the agent in the same write, for its holder and for a person', async () => {
  await withHeldTask('collaborator', async ({ worker, holder }) => {
    const done = await holder.run(['task', 'done', 'Fix login', '--fields', 'previous'])
    expect(done.status, done.stderr).toBe(0)
    expect(done.stderr).not.toContain('still holds it')
    expect(done.json().previous.data).toMatchObject({
      status: 'doing',
      linkedAgentNodeId: holder.nodeId,
    })
    expect(await nodeData(worker, task.id)).toMatchObject({
      status: 'done',
      linkedAgentNodeId: null,
    })

    // The agent is free: the same agent claims again, and a person ends it for the agent.
    const again = await holder.run(['task', 'claim', '--task', 'Fix login'])
    expect(again.status, again.stderr).toBe(0)
    const person = await personCli(worker, ['task', 'done', 'Fix login'])
    expect(person.status, person.stderr).toBe(0)
    expect(await nodeData(worker, task.id)).toMatchObject({
      status: 'done',
      linkedAgentNodeId: null,
    })
    // It keeps running: only the link ended.
    const agents = await holder.run(['agent', 'list'])
    expect(agents.status, agents.stderr).toBe(0)
    expect(agents.json().agents).toContainEqual(
      expect.objectContaining({ nodeId: holder.nodeId, taskNodeId: null }),
    )
  })
})

test('a person ends a held task from their own shell, a terminal an agent started does not', async () => {
  test.skip(process.platform === 'win32', 'Agent activity is observed in bash and zsh only')
  await withHeldTask('collaborator', async ({ worker, holder, other }) => {
    const done = (binding: { nodeId: string; sessionId: string }, label: string) =>
      terminalCommand(worker, binding, `opencove task done 'Fix login' -o json`, label)

    const started = await other.run(['terminal', 'run', 'sh', '--title', 'Started', '-q'])
    const nodeId = started.stdout.trim()
    const { node } = await worker.invoke<{ node: { sessionId: string } }>(
      'node.get',
      { nodeId },
      'query',
    )
    const refused = await done({ nodeId, sessionId: node.sessionId }, 'DONE_FROM_STARTED')
    expect(refused).toMatch(/\bexit=4\b/)
    expect(await nodeData(worker, task.id)).toMatchObject({
      status: 'doing',
      linkedAgentNodeId: holder.nodeId,
    })

    const shell = await worker.createTerminal(projectId, 'terminal', MAIN, '/bin/bash')
    expect(await done(shell, 'DONE_FROM_SHELL')).toMatch(/\bexit=0\b/)
    expect(await nodeData(worker, task.id)).toMatchObject({
      status: 'done',
      linkedAgentNodeId: null,
    })
  })
})
