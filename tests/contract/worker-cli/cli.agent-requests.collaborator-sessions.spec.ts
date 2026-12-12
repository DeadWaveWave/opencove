import { expect, test } from '@playwright/test'
import { shellWord } from '../../../src/app/cli/core/shellWord'
import type { GetNodeResult } from '../../../src/shared/contracts/dto/nodeControl'
import type { Binding } from './fixture'
import { terminalCommand } from './terminal'
import { MAIN, note, personCli, projectId, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

/** A person's shell is exempt only where the Worker observes agent activity: bash or zsh. */
const OBSERVED_SHELL = process.platform === 'win32' ? undefined : '/bin/bash'

test("a Collaborator agent ends only sessions its tree started; the person's own shell ends any", async () => {
  await withAgentRequest(
    {
      settings: { agentControlLevel: 'collaborator' },
      nodes: [note('request-scratch', 'Scratch', 900, 40, 'Draft')],
      mainNodeIds: ['request-scratch'],
    },
    async ({ worker, cli }) => {
      const state = async (nodeId: string) =>
        (await personCli(worker, ['terminal', 'get', '--node', nodeId])).stdout
      const theirs = await worker.createTerminal(projectId, 'terminal', MAIN)
      await expect.poll(async () => JSON.parse(await state(theirs.nodeId)).state).toBe('running')

      // A note is canvas content: deleting it is fine at this level.
      const deleted = await cli.run(['node', 'delete', '--node', 'request-scratch'])
      expect(deleted.status, deleted.stderr).toBe(0)
      expect(deleted.json()).toMatchObject({ nodeId: 'request-scratch', session: 'none' })

      // A terminal the agent started: stopping it is fine.
      const mine = (await cli.run(['terminal', 'run', 'sh', '--title', 'Mine', '-q'])).stdout.trim()
      expect(mine).not.toBe('')
      const stopped = await cli.run(['terminal', 'stop', '--node', mine])
      expect(stopped.status, stopped.stderr).toBe(0)

      // The person's running terminal: neither stop nor delete, and it keeps running.
      const stop = await cli.run(['terminal', 'stop', '--node', theirs.nodeId])
      expect(stop.status, stop.stderr).toBe(4)
      expect(stop.error().message).toContain('Nothing was changed.')
      expect(stop.error().message).toContain('Operator agent control level')
      const remove = await cli.run(['node', 'delete', '--node', theirs.nodeId])
      expect(remove.status, remove.stderr).toBe(4)
      expect(remove.error().message).toContain('Nothing was changed.')
      expect(JSON.parse(await state(theirs.nodeId)).state).toBe('running')

      // A terminal the agent started is bound the same way, and is not offered a setting that
      // cannot apply to it. Both terminals below run the real CLI with their own session grant.
      const stopTheirs = (shell: Binding, label: string) =>
        terminalCommand(
          worker,
          shell,
          ['opencove', 'terminal', 'stop', '--node', theirs.nodeId, '-o', 'json']
            .map(shellWord)
            .join(' '),
          label,
        )
      const started = (
        await cli.run(['terminal', 'run', 'sh', '--title', 'Started', '-q'])
      ).stdout.trim()
      const startedNode = await worker.invoke<GetNodeResult>(
        'node.get',
        { nodeId: started },
        'query',
      )
      const fromStarted = (
        await stopTheirs(
          { nodeId: started, sessionId: String(startedNode.node.sessionId) },
          'STOP_FROM_STARTED',
        )
      ).replaceAll('\n', '')
      expect(fromStarted).toMatch(/\bexit=4\b/)
      expect(fromStarted).toContain(
        'session.stopNode would end a session this terminal did not start; a terminal that another session started ends only what it started. A person can stop it in OpenCove. Nothing was changed.',
      )
      expect(fromStarted).not.toContain('Operator')
      expect(JSON.parse(await state(theirs.nodeId)).state).toBe('running')

      // The person's own shell (a plain terminal no session started, an interactive shell whose
      // agent activity the Worker observes) keeps the power to stop it.
      const shell = await worker.createTerminal(projectId, 'terminal', MAIN, OBSERVED_SHELL)
      expect(await stopTheirs(shell, 'STOP_FROM_SHELL')).toMatch(/\bexit=0\b/)
      await expect.poll(async () => JSON.parse(await state(theirs.nodeId)).state).toBe('exited')
      const closed = await cli.run(['node', 'delete', '--node', theirs.nodeId])
      expect(closed.status, closed.stderr).toBe(0)
      expect(closed.json()).toMatchObject({ nodeId: theirs.nodeId, session: 'none' })
    },
  )
})
