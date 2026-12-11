import { expect, test } from '@playwright/test'
import type { ListNodesResult } from '../../../src/shared/contracts/dto/nodeControl'
import { terminalCommand } from './terminal'
import { createOutputTerminal, projectId, spaceId } from './cli.output.helpers'
import { withWorker, type Binding, type WorkerFixture } from './fixture'

/** The JSON one CLI call printed in the caller's terminal, with its exit status. */
async function cli(worker: WorkerFixture, shell: Binding, command: string, label: string) {
  const output = (await terminalCommand(worker, shell, command, label))
    .split('\n')
    .filter(line => !line.startsWith('Notice: '))
    .join('\n')
  const exit = Number(/\bexit=(\d+)\b/.exec(output)?.[1] ?? NaN)
  const body = output.slice(0, output.lastIndexOf('exit='))
  const json = JSON.parse(
    body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1).replaceAll('\n', ''),
  )
  return { exit, json }
}

const note = (id: string, title: string, x: number) => ({
  id,
  kind: 'note',
  title,
  position: { x, y: 40 },
  width: 300,
  height: 200,
  task: { text: title },
})

test('an agent in Space A sees B only as elsewhere and deletes only A by default', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withWorker(async worker => {
    await worker.seed(
      projectId,
      [note('note-a', 'Progress', 40), note('note-b', 'Progress', 9040)],
      [
        {
          id: spaceId,
          name: 'Main',
          directoryPath: worker.workspace,
          nodeIds: ['note-a'],
          rect: { x: 0, y: 0, width: 8000, height: 8000 },
        },
        {
          id: 'space-review',
          name: 'Review',
          directoryPath: worker.workspace,
          nodeIds: ['note-b'],
          rect: { x: 9000, y: 0, width: 2000, height: 2000 },
        },
      ],
    )
    const shell = await createOutputTerminal(worker)

    const listed = await cli(worker, shell, 'opencove node list --kind note', 'LIST')
    expect(listed.exit).toBe(0)
    expect(listed.json.nodes.map((n: { id: string }) => n.id)).toEqual(['note-a'])
    expect(listed.json.scope).toMatchObject({ space: { id: spaceId, name: 'Main' } })
    expect(listed.json.elsewhere).toBe(1)

    const wide = await cli(worker, shell, 'opencove node list --kind note --project @self', 'WIDE')
    expect(wide.json.nodes.map((n: { id: string }) => n.id).toSorted()).toEqual([
      'note-a',
      'note-b',
    ])
    expect(wide.json).toMatchObject({ scope: { space: null }, elsewhere: 0 })

    // The kind list prints compact rows: Space names and a bounded preview, no per-row IDs.
    const notes = await cli(worker, shell, 'opencove note list --project @self', 'NOTES')
    expect(notes.exit).toBe(0)
    expect(
      (notes.json.nodes as Array<{ id: string }>).toSorted((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([
      { id: 'note-a', title: 'Progress', space: 'Main', preview: 'Progress', chars: 8 },
      { id: 'note-b', title: 'Progress', space: 'Review', preview: 'Progress', chars: 8 },
    ])

    const preview = await cli(
      worker,
      shell,
      'opencove node delete --kind note --title progress --all --dry-run',
      'PREVIEW',
    )
    expect(preview.exit).toBe(0)
    expect(preview.json).toMatchObject({
      dryRun: true,
      changed: 1,
      failed: 0,
      elsewhere: 1,
      scope: { space: { id: spaceId } },
      results: [{ target: 'note-a', changed: true, createdByYou: false }],
    })

    const deleted = await cli(
      worker,
      shell,
      'opencove node delete --kind note --title progress --all',
      'DELETE',
    )
    expect(deleted.json).toMatchObject({ dryRun: false, changed: 1, failed: 0, elsewhere: 1 })
    expect(deleted.json.results.map((r: { target: string }) => r.target)).toEqual(
      preview.json.results.map((r: { target: string }) => r.target),
    )
    const left = await worker.invoke<ListNodesResult>(
      'node.list',
      { projectId, kind: 'note' },
      'query',
    )
    expect(left.nodes.map(n => n.id)).toEqual(['note-b'])
  })
})
