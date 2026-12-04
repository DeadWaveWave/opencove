import { expect } from '@playwright/test'
import type { SeedWorkspace } from '../../e2e/workspace-canvas.helpers'
import { withWorker, type WorkerFixture, type Binding } from './fixture'
export { spaceComparisonCommand, projectId, spaceId } from '../../e2e/cli.output.helpers'
import { projectId, spaceId } from '../../e2e/cli.output.helpers'

export async function createOutputTerminal(
  worker: WorkerFixture,
  kind: 'terminal' | 'agent' = 'terminal',
) {
  const binding = await worker.createTerminal(projectId, kind, spaceId)
  // With no renderer attached, the real Worker owns this fixed grid for the entire test.
  // A CLI-created terminal spawns at the estimate for its frame (#905). The helper asks for a
  // 760 x 540 frame, clamped to the terminal maximum of 720 x 520. At font size 13 a cell is
  // 7.8 x 14.95 px: cols = floor((720 - 26) / 7.8) = 88 and rows = floor((520 - 50) / 14.95) = 31.
  // The agent frame (760 x 540) is clamped to the agent range, giving 720 x 540: cols = 88 as above
  // and rows = floor((540 - 50) / 14.95) = 32.
  const expected = kind === 'terminal' ? { cols: 88, rows: 31 } : { cols: 88, rows: 32 }
  expect(
    await worker.invoke('session.presentationSnapshot', { sessionId: binding.sessionId }, 'query'),
  ).toMatchObject(expected)
  return binding
}

export async function withOutputWorkspace(
  nodes: SeedWorkspace['nodes'],
  execute: (worker: WorkerFixture, shell: Binding) => Promise<void>,
) {
  await withWorker(async worker => {
    await worker.seed(projectId, nodes, [
      {
        id: spaceId,
        name: 'Main',
        directoryPath: worker.workspace,
        nodeIds: nodes.map(n => n.id),
        rect: { x: 0, y: 0, width: 8000, height: 8000 },
      },
    ])
    await execute(worker, await createOutputTerminal(worker))
  })
}
