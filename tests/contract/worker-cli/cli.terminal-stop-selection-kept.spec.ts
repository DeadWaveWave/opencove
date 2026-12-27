import { expect, test } from '@playwright/test'
import type { ListNodesResult } from '../../../src/shared/contracts/dto/nodeControl'
import { MAIN, REVIEW, personCli, projectId, withAgentRequest } from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'

test.setTimeout(120_000)

const workspace = { nodes: [], mainNodeIds: [], reviewNodeIds: [] }

async function terminalOf(worker: WorkerFixture, id: string) {
  const { nodes } = await worker.invoke<ListNodesResult>('node.list', { projectId }, 'query')
  return nodes.find(node => node.id === id)
}

/** The request `terminal stop --title Shell --all` sends from Main for one terminal. */
const callStop = (worker: WorkerFixture, input: unknown) =>
  personCli(worker, ['api', 'call', 'session.stopNode', '--input', JSON.stringify(input)])

test('a terminal renamed or moved after the selection is not stopped', async () => {
  await withAgentRequest(workspace, async ({ worker }) => {
    const renamed = await worker.createTerminal(projectId, 'terminal', MAIN)
    const moved = await worker.createTerminal(projectId, 'terminal', MAIN)
    const kept = await worker.createTerminal(projectId, 'terminal', MAIN)
    const selected = {
      expectedKinds: ['terminal'],
      expectedState: 'running',
      expectedTitles: ['Shell'],
      expectedSpaceIds: [MAIN],
    }

    // B renames one and moves another to Review before A's stops go out.
    await worker.invoke('node.update', { nodeId: renamed.nodeId, kind: 'terminal', title: 'Mine' })
    await worker.invoke('node.move', {
      nodeIds: [moved.nodeId],
      to: { kind: 'space', spaceId: REVIEW },
    })

    for (const [binding, reason] of [
      [renamed, 'unexpected_title'],
      [moved, 'unexpected_space'],
    ] as const) {
      const refused = await callStop(worker, { ...binding, ...selected })
      expect(refused.status).not.toBe(0)
      expect(refused.error()).toMatchObject({
        code: 'node.unsupported_operation',
        details: { reason, nodeId: binding.nodeId },
      })
      // Nothing was killed: the process is still the one the terminal runs.
      expect((await terminalOf(worker, binding.nodeId))?.terminal?.state).toBe('running')
    }

    // The one that still matches is stopped.
    const stopped = await callStop(worker, { ...kept, ...selected })
    expect(stopped.status, stopped.stderr).toBe(0)
    expect(stopped.json()).toMatchObject({ requested: true, stopped: true })
  })
})
