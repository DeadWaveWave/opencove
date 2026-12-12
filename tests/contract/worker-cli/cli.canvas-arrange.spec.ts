import { expect, test } from '@playwright/test'
import type { ListNodesResult } from '../../../src/shared/contracts/dto/nodeControl'
import { jsonOutput, terminalCommand } from './terminal'
import { createOutputTerminal, projectId, spaceId } from './cli.output.helpers'
import { withWorker } from './fixture'
import { listNodes, listSpaces, withAgentRequest } from './agent-requests.helpers'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import { findArrangeContainmentViolations } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.nesting'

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
    expect(dry).toEqual({ changed: true, dryRun: true, projectId, spaceId: null })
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
        'opencove canvas arrange --fields changed,nodes',
        'ARRANGE_AGAIN',
      ),
    )
    expect(again).toEqual({ changed: false, nodes: [] })
    expect(await frames()).toEqual(after)
  })
})

test('arranging a Space keeps its child Space and the child note inside it', async () => {
  test.setTimeout(120_000)
  await withAgentRequest({}, async ({ worker, cli }) => {
    const run = async (argv: string[]) => {
      const result = await cli.run(argv)
      expect(result.status, `${argv.join(' ')}: ${result.stderr}`).toBe(0)
      return result.json()
    }
    await run(['space', 'create', '--name', 'Research'])
    for (const title of ['Sources', 'Summary', 'Questions']) {
      await run(['node', 'create', 'note', '--space', 'Research', '--title', title])
    }
    await run(['space', 'create', '--name', 'Later', '--in', 'Research', '--move', 'Questions'])

    const argv = ['canvas', 'arrange', '--space', 'Research']
    const dry = await run([...argv, '--dry-run'])
    const arranged = await run(argv)
    expect(arranged).toMatchObject({ changed: true, warnings: [] })
    expect(dry).toMatchObject({ dryRun: true, nodes: arranged.nodes, spaces: arranged.spaces })

    // I1 on the stored layout: Later inside Research, every note inside its own Space.
    const spaces = await listSpaces(worker)
    const nodes = await listNodes(worker)
    const later = spaces.find(space => space.name === 'Later')!
    const research = spaces.find(space => space.name === 'Research')!
    expect(later.parentSpaceId).toBe(research.id)
    expect(
      findArrangeContainmentViolations({
        spaces: spaces.map(space => ({
          id: space.id,
          parentSpaceId: space.parentSpaceId,
          rect: space.rect ?? null,
          nodeIds: nodes.filter(node => node.spaceId === space.id).map(node => node.id),
        })),
        nodes: nodes.map(node => ({
          id: node.id,
          position: { x: node.frame.x, y: node.frame.y },
          data: { kind: 'note' as const, width: node.frame.width, height: node.frame.height },
        })),
        padding: 0,
      }),
    ).toEqual([])
    expect(nodes.find(node => node.title === 'Questions')?.spaceId).toBe(later.id)
    // The child is a block of its own: Research's notes are packed beside it, not over it.
    for (const title of ['Sources', 'Summary']) {
      const frame = nodes.find(node => node.title === title)!.frame
      expect(rectsOverlap(frame, later.rect!), `${title} overlaps Later`).toBe(false)
    }

    expect(await run(argv)).toMatchObject({ changed: false, nodes: [], spaces: [] })
  })
})
