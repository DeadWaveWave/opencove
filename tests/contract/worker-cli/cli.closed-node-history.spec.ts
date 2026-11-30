import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { shellWord } from '../../../src/app/cli/core/shellWord'
import { createAgentWaitArgs } from '../../support/cliNodeCreateAgentWait'
import { initialAgentWaitStub } from '../../support/initialAgentWaitStub'
import { withWorker, type Binding, type WorkerFixture } from './fixture'
import { jsonOutput, terminalCommand } from './terminal'

const projectId = 'closed-history-project'

async function opencove(worker: WorkerFixture, shell: Binding, label: string, ...args: string[]) {
  return terminalCommand(worker, shell, ['opencove', ...args].map(shellWord).join(' '), label)
}

/** The framed terminal output of a failing command: its exit status and the JSON error. */
function failure(output: string) {
  const compact = output.replaceAll('\n', '')
  const exit = Number(compact.match(/\bexit=(\d+)\b/)?.[1])
  const start = compact.indexOf('{"error"')
  const error = JSON.parse(compact.slice(start, compact.lastIndexOf('}') + 1)).error
  return { exit, error }
}

test('replies stay readable by full node ID after Close and a Worker restart, until history clear', async () => {
  test.skip(process.platform === 'win32', 'The strict Claude stub needs POSIX hooks')
  test.setTimeout(120_000)
  await withWorker(
    async worker => {
      await worker.seed(projectId, [], [], { agentFullAccess: false })
      const shell = await worker.createTerminal(projectId)
      const created = jsonOutput(
        await opencove(
          worker,
          shell,
          'CLOSED_CREATE',
          ...createAgentWaitArgs('claude-code', 'Initial reply'),
        ),
      ) as { node: { id: string }; turnId: string }
      const nodeId = created.node.id
      const turnId = created.turnId
      expect(turnId).toBeTruthy()

      const deleted = await opencove(
        worker,
        shell,
        'CLOSED_DELETE',
        'node',
        'delete',
        '--node',
        nodeId,
      )
      expect(deleted).toMatch(/\bexit=0\b/)
      await worker.restart()
      const reader = await worker.createTerminal(projectId)

      const exact = jsonOutput(
        await opencove(
          worker,
          reader,
          'CLOSED_EXACT',
          'agent',
          'read',
          '--node',
          nodeId,
          '--turn',
          turnId,
          '-o',
          'json',
        ),
      )
      expect(exact).toMatchObject({
        nodeId,
        turnId,
        message: 'Initial stub reply',
        persisted: true,
        nodeClosed: true,
      })
      const latest = jsonOutput(
        await opencove(
          worker,
          reader,
          'CLOSED_LATEST',
          'agent',
          'read',
          '--node',
          nodeId,
          '-o',
          'json',
        ),
      )
      expect(latest).toMatchObject({ turnId, message: 'Initial stub reply', nodeClosed: true })

      const never = failure(
        await opencove(
          worker,
          reader,
          'CLOSED_NEVER',
          'agent',
          'read',
          '--node',
          randomUUID(),
          '-o',
          'json',
        ),
      )
      expect(never.exit).toBe(1)
      expect(never.error.code).toBe('node.not_found')

      const cleared = jsonOutput(
        await opencove(
          worker,
          reader,
          'CLOSED_CLEAR',
          'agent',
          'history',
          'clear',
          '--node',
          nodeId,
          '-o',
          'json',
        ),
      ) as { archive: { status: string; removed: number } }
      expect(cleared.archive.status).toBe('cleared')
      expect(cleared.archive.removed).toBeGreaterThanOrEqual(1)
      const gone = failure(
        await opencove(
          worker,
          reader,
          'CLOSED_GONE',
          'agent',
          'read',
          '--node',
          nodeId,
          '-o',
          'json',
        ),
      )
      expect(gone.exit).toBe(1)
      expect(gone.error.code).toBe('node.not_found')
    },
    {
      agentSessionScenario: 'claude-prompt-strict',
      prepare: async root => {
        const script = join(root, 'initial-agent.mjs')
        await writeFile(script, initialAgentWaitStub)
        return { OPENCOVE_TEST_AGENT_STUB_SCRIPT: script }
      },
    },
  )
})
