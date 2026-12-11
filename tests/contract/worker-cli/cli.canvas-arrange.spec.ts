import { expect, test } from '@playwright/test'
import type { ListNodesResult } from '../../../src/shared/contracts/dto/nodeControl'
import { jsonOutput, terminalCommand } from './terminal'
import { createOutputTerminal, projectId, spaceId } from './cli.output.helpers'
import { withWorker } from './fixture'

function note(id: string, x: number, y: number) {
  return {
    id,
    kind: 'note' as const,
    title: id,
    position: { x, y },
    width: 300,
    height: 200,
    task: { text: 'Review' },
  }
}

test('an agent arranges its own project canvas from a terminal inside OpenCove', async () => {
  test.setTimeout(120_000)
  await withWorker(async worker => {
    await worker.seed(
      projectId,
      [note('cli-arrange-a', 2013, 1807), note('cli-arrange-b', 2090, 1850)],
      [
        {
          id: spaceId,
          name: 'Main',
          directoryPath: worker.workspace,
          nodeIds: [],
          rect: { x: 0, y: 0, width: 1600, height: 700 },
        },
      ],
    )
    const shell = await createOutputTerminal(worker)
    const frames = async () =>
      Object.fromEntries(
        (await worker.invoke<ListNodesResult>('node.list', { projectId }, 'query')).nodes.map(
          node => [node.id, node.frame],
        ),
      )
    const before = await frames()

    const dry = jsonOutput(
      await terminalCommand(
        worker,
        shell,
        'opencove canvas arrange --dry-run --fields changed,dryRun,projectId,spaceId',
        'ARRANGE_DRY',
      ),
    )
    expect(dry).toEqual({ changed: false, dryRun: true, projectId, spaceId: null })
    expect(await frames()).toEqual(before)

    const arranged = jsonOutput(
      await terminalCommand(
        worker,
        shell,
        'opencove canvas arrange --fields changed,dryRun,projectId',
        'ARRANGE_RUN',
      ),
    )
    expect(arranged).toEqual({ changed: true, dryRun: false, projectId })
    const after = await frames()
    expect(after['cli-arrange-a']).not.toEqual(before['cli-arrange-a'])

    const again = jsonOutput(
      await terminalCommand(
        worker,
        shell,
        'opencove canvas arrange --fields changed,moved',
        'ARRANGE_AGAIN',
      ),
    )
    expect(again).toEqual({ changed: false, moved: [] })
    expect(await frames()).toEqual(after)
  })
})
