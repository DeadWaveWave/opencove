import { expect, test } from '@playwright/test'
import { shellWord } from '../../../src/app/cli/core/shellWord'
import type { PrepareOrReviveSessionResult } from '../../../src/shared/contracts/dto/controlSurface'
import type { GetNodeResult } from '../../../src/shared/contracts/dto/nodeControl'
import { withWorker, type Binding, type WorkerFixture } from './fixture'
import { alive } from './processes'
import { jsonOutput, terminalCommand } from './terminal'

const projectId = 'agent-stop-close-project'

async function opencove(worker: WorkerFixture, shell: Binding, label: string, ...args: string[]) {
  return terminalCommand(worker, shell, ['opencove', ...args].map(shellWord).join(' '), label)
}

function failure(output: string) {
  const compact = output.replaceAll('\n', '')
  const exit = Number(compact.match(/\bexit=(\d+)\b/)?.[1])
  const start = compact.indexOf('{"error"')
  return { exit, error: JSON.parse(compact.slice(start, compact.lastIndexOf('}') + 1)).error }
}

test('agent stop closes an agent window like Close, refuses a terminal, and recovery never resumes the closed one', async () => {
  test.skip(process.platform === 'win32', 'The POSIX agent stub and shell framing are used here')
  test.setTimeout(180_000)
  await withWorker(
    async worker => {
      await worker.seed(projectId)
      // The person's shell: an interactive bash, whose agent activity the Worker observes.
      const runner = await worker.createTerminal(projectId, 'terminal', undefined, '/bin/bash')
      const victim = await worker.createTerminal(projectId)
      const before = new Set(await worker.liveProcesses())
      const agent = await worker.createTerminal(projectId, 'agent')
      await expect.poll(() => worker.snapshot(agent.sessionId)).toContain('ready')
      const agentPids = (await worker.liveProcesses()).filter(pid => !before.has(pid))
      expect(agentPids.length, 'the agent window owns a process').toBeGreaterThan(0)

      // Control: an agent whose process merely exited. It is still a window and is resumed later.
      const exited = await worker.createTerminal(projectId, 'agent')
      await expect.poll(() => worker.snapshot(exited.sessionId)).toContain('ready')
      const accepted = await worker.invoke<{ accepted: boolean }>('session.writeNode', {
        ...exited,
        data: '0\r',
      })
      expect(accepted.accepted).toBe(true)
      await expect
        .poll(
          async () =>
            (await worker.invoke<GetNodeResult>('node.get', { nodeId: exited.nodeId }, 'query'))
              .node.status,
          { timeout: 20_000 },
        )
        .toBe('exited')

      const stopped = jsonOutput(
        await opencove(
          worker,
          runner,
          'STOP_AGENT',
          'agent',
          'stop',
          '--node',
          agent.nodeId,
          '-o',
          'json',
        ),
      )
      expect(stopped).toEqual({
        changed: true,
        nodeId: agent.nodeId,
        sessionId: agent.sessionId,
        closed: true,
        runtimeCleanup: { attempted: true, ok: true },
        session: 'stopped',
        task: null,
      })
      await expect(worker.invoke('node.get', { nodeId: agent.nodeId }, 'query')).rejects.toThrow(
        /node\.not_found/,
      )
      await expect.poll(() => agentPids.filter(alive), { timeout: 20_000 }).toEqual([])

      const refused = failure(
        await opencove(
          worker,
          runner,
          'STOP_TERMINAL',
          'agent',
          'stop',
          '--node',
          victim.nodeId,
          '-o',
          'json',
        ),
      )
      expect(refused.exit).toBe(1)
      expect(refused.error.code).toBe('node.unsupported_operation')
      expect(refused.error.next).toContain(`opencove node delete --node ${victim.nodeId}`)
      expect(await worker.snapshot(victim.sessionId)).toBeDefined()
      expect(
        (await worker.invoke<GetNodeResult>('node.get', { nodeId: victim.nodeId }, 'query')).node
          .id,
      ).toBe(victim.nodeId)

      await worker.restart()
      const prepared = await worker.invoke<PrepareOrReviveSessionResult>(
        'session.prepareOrRevive',
        { workspaceId: projectId },
      )
      const ids = prepared.nodes.map(node => node.nodeId)
      expect(ids).toContain(exited.nodeId)
      expect(ids).not.toContain(agent.nodeId)
    },
    { agentSessionScenario: 'exit-code-on-input' },
  )
})
