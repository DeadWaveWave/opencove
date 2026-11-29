import { expect, test } from '@playwright/test'
import { jsonOutput, terminalCommand } from './terminal'
import { withWorker, type Binding, type WorkerFixture } from './fixture'
import type { GetNodeResult } from '../../../src/shared/contracts/dto/nodeControl'
import type { PrepareOrReviveSessionResult } from '../../../src/shared/contracts/dto/controlSurface'

const projectId = 'agent-exit-project'

type ObservedNode = {
  status?: string
  exitCode?: number
  endedAt?: string
  sessionId?: string
}

async function readNode(worker: WorkerFixture, agent: Binding): Promise<ObservedNode> {
  return (await worker.invoke<GetNodeResult>('node.get', { nodeId: agent.nodeId }, 'query'))
    .node as ObservedNode
}

async function writeInput(worker: WorkerFixture, agent: Binding, data: string) {
  const accepted = await worker.invoke<{ accepted: boolean }>('session.writeNode', {
    ...agent,
    data,
  })
  expect(accepted.accepted).toBe(true)
}

test('the Worker records an agent exit with its code, with no renderer connected, and keeps it across a restart', async () => {
  test.setTimeout(180_000)
  await withWorker(
    async worker => {
      await worker.seed(projectId)
      const failing = await worker.createTerminal(projectId, 'agent')
      const clean = await worker.createTerminal(projectId, 'agent')
      const survivor = await worker.createTerminal(projectId, 'agent')
      const shell = await worker.createTerminal(projectId, 'terminal')
      await expect.poll(() => worker.snapshot(failing.sessionId)).toContain('ready')
      await expect.poll(() => worker.snapshot(clean.sessionId)).toContain('ready')

      await writeInput(worker, failing, '3\r')
      await writeInput(worker, clean, '0\r')

      await expect
        .poll(() => readNode(worker, failing), { timeout: 20_000 })
        .toMatchObject({ status: 'failed', exitCode: 3 })
      await expect
        .poll(() => readNode(worker, clean), { timeout: 20_000 })
        .toMatchObject({ status: 'exited', exitCode: 0 })
      const failed = await readNode(worker, failing)
      const exited = await readNode(worker, clean)
      expect(new Date(failed.endedAt!).toISOString()).toBe(failed.endedAt)
      expect(new Date(exited.endedAt!).toISOString()).toBe(exited.endedAt)
      // An agent created without a prompt waits for input, so it is standby, not an exit outcome.
      expect(await readNode(worker, survivor)).toMatchObject({ status: 'standby' })

      const listed = jsonOutput(
        await terminalCommand(worker, shell, 'opencove node list -o json', 'EXIT_LIST'),
      ) as { nodes: (ObservedNode & { id: string; sessionStatus?: string })[] }
      expect(listed.nodes.find(node => node.id === failing.nodeId)).toMatchObject({
        sessionStatus: 'failed',
        exitCode: 3,
        endedAt: failed.endedAt,
      })
      expect(listed.nodes.find(node => node.id === clean.nodeId)).toMatchObject({
        sessionStatus: 'exited',
        exitCode: 0,
      })

      await worker.restart()

      expect(await readNode(worker, failing)).toMatchObject({
        status: 'failed',
        exitCode: 3,
        endedAt: failed.endedAt,
      })
      expect(await readNode(worker, clean)).toMatchObject({
        status: 'exited',
        exitCode: 0,
        endedAt: exited.endedAt,
      })
      // The shutdown killed this agent's process; that is the Worker's own doing, not an outcome.
      const afterRestart = await readNode(worker, survivor)
      expect(afterRestart.status).toBe('standby')
      expect(afterRestart.exitCode).toBeUndefined()
      expect(afterRestart.endedAt).toBeUndefined()
    },
    { agentSessionScenario: 'exit-code-on-input' },
  )
})

test('an agent that exited or failed but was not closed is resumed at the next start', async () => {
  test.setTimeout(180_000)
  await withWorker(
    async worker => {
      await worker.seed(projectId)
      const failing = await worker.createTerminal(projectId, 'agent')
      const clean = await worker.createTerminal(projectId, 'agent')
      await expect.poll(() => worker.snapshot(failing.sessionId)).toContain('ready')
      await expect.poll(() => worker.snapshot(clean.sessionId)).toContain('ready')
      await writeInput(worker, failing, '3\r')
      await writeInput(worker, clean, '0\r')
      await expect
        .poll(() => readNode(worker, failing), { timeout: 20_000 })
        .toMatchObject({ status: 'failed' })
      await expect
        .poll(() => readNode(worker, clean), { timeout: 20_000 })
        .toMatchObject({ status: 'exited' })

      await worker.restart()

      const prepared = await worker.invoke<PrepareOrReviveSessionResult>(
        'session.prepareOrRevive',
        {
          workspaceId: projectId,
          nodeIds: [failing.nodeId, clean.nodeId],
        },
      )
      for (const agent of [failing, clean]) {
        const runtime = prepared.nodes.find(node => node.nodeId === agent.nodeId)
        expect(runtime, `${agent.nodeId} is prepared`).toBeDefined()
        // Only recovery abandoning the conversation ('stopped') yields a fallback terminal.
        expect(runtime!.recoveryState).not.toBe('fallback_terminal')
        expect(runtime!.kind).toBe('agent')
        expect(runtime!.sessionId).toBeTruthy()
      }
    },
    { agentSessionScenario: 'exit-code-on-input' },
  )
})
