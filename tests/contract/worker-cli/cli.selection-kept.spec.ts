import { expect, test } from '@playwright/test'
import type { ListNodesResult } from '../../../src/shared/contracts/dto/nodeControl'
import {
  MAIN,
  REVIEW,
  note,
  personCli,
  projectId,
  withAgentRequest,
  type CliResult,
} from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'

test.setTimeout(120_000)

const task = (id: string, title: string, status: string, x: number, y: number) => ({
  id,
  kind: 'task' as const,
  title,
  position: { x, y },
  width: 300,
  height: 200,
  task: { requirement: title, status, priority: 'medium', tags: [], linkedAgentNodeId: null },
})

/** Main holds the agent "Builder", two notes, two done tasks and one to do; Review one note. */
const mainNodes = [
  note('note-draft-a', 'Draft A', 900, 100),
  note('note-draft-b', 'Draft B', 900, 400),
  task('task-login', 'Fix login', 'done', 1300, 100),
  task('task-ship', 'Ship', 'done', 1300, 400),
  task('task-docs', 'Docs', 'todo', 1300, 700),
]
const reviewNodes = [note('note-anchor', 'Anchor', 2500, 100)]
const workspace = {
  nodes: [...mainNodes, ...reviewNodes],
  mainNodeIds: mainNodes.map(node => node.id),
  reviewNodeIds: reviewNodes.map(node => node.id),
}

async function nodeById(worker: WorkerFixture, id: string) {
  const { nodes } = await worker.invoke<ListNodesResult>('node.list', { projectId }, 'query')
  return nodes.find(node => node.id === id)
}

const targets = (result: CliResult) =>
  (result.json().results as { target: string }[]).map(row => row.target).toSorted()

/** The request the CLI sends for the write, as the first client would send it. */
const callDelete = (worker: WorkerFixture, input: unknown) =>
  personCli(worker, ['api', 'call', 'node.delete', '--input', JSON.stringify(input)])

test('a note moved out of the Space after the selection is not deleted', async () => {
  await withAgentRequest(workspace, async ({ worker, cli }) => {
    // A selects the notes of its Space (the CLI's own preview of the write).
    const preview = await cli.run(['node', 'delete', '--kind', 'note', '--all', '--dry-run'])
    expect(preview.status, preview.stderr).toBe(0)
    const selected = targets(preview)
    expect(selected).toEqual(['note-draft-a', 'note-draft-b'])

    // B moves one of them to Review before A's write commits.
    await worker.invoke('node.move', {
      nodeIds: ['note-draft-b'],
      to: { kind: 'space', spaceId: REVIEW },
    })

    // A's write: the request `node delete --kind note --all` sends from Main.
    const deleted = await callDelete(worker, {
      nodeIds: selected,
      expectedKinds: ['note'],
      expectedSpaceIds: [MAIN],
    })
    expect(deleted.stderr).not.toMatch(/token|bearer|credential/i)
    const answer = deleted.json()
    expect(answer).toMatchObject({ changed: 1, failed: 1 })
    expect(answer.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ target: 'note-draft-a', ok: true, changed: true }),
        expect.objectContaining({
          target: 'note-draft-b',
          ok: false,
          changed: false,
          error: {
            code: 'node.unsupported_operation',
            reason: 'unexpected_space',
            message: 'Note "Draft B" is in another Space now. It was not deleted.',
          },
        }),
      ]),
    )
    expect(JSON.stringify(answer)).not.toMatch(/token|bearer|credential/i)
    expect(await nodeById(worker, 'note-draft-a')).toBeUndefined()
    expect((await nodeById(worker, 'note-draft-b'))?.spaceId).toBe(REVIEW)

    // A move of the same selection is refused whole: nothing moves.
    const moved = await personCli(worker, [
      'api',
      'call',
      'node.move',
      '--input',
      JSON.stringify({
        nodeIds: ['note-draft-b'],
        to: { kind: 'root' },
        expectedKinds: ['note'],
        expectedSpaceIds: [MAIN],
      }),
    ])
    expect(moved.status).not.toBe(0)
    expect(moved.error()).toMatchObject({
      code: 'node.unsupported_operation',
      details: { reason: 'unexpected_space', nodeId: 'note-draft-b', spaceId: REVIEW },
    })
    expect((await nodeById(worker, 'note-draft-b'))?.spaceId).toBe(REVIEW)
  })
})

test('a done task reopened after the selection is not deleted', async () => {
  await withAgentRequest(workspace, async ({ worker, cli }) => {
    const preview = await cli.run([
      'node',
      'delete',
      '--kind',
      'task',
      '--state',
      'done',
      '--all',
      '--dry-run',
    ])
    expect(preview.status, preview.stderr).toBe(0)
    const selected = targets(preview)
    expect(selected).toEqual(['task-login', 'task-ship'])

    // B reopens one before A's write commits.
    await worker.invoke('node.update', {
      nodeId: 'task-login',
      kind: 'task',
      data: { status: 'todo' },
    })

    const deleted = await callDelete(worker, {
      nodeIds: selected,
      expectedKinds: ['task'],
      expectedState: 'done',
      expectedSpaceIds: [MAIN],
    })
    const answer = deleted.json()
    expect(answer).toMatchObject({ changed: 1, failed: 1 })
    expect(answer.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: 'task-login',
          ok: false,
          changed: false,
          error: {
            code: 'node.unsupported_operation',
            reason: 'unexpected_state',
            message: 'Task "Fix login" is todo now, not done. It was not deleted.',
          },
        }),
        expect.objectContaining({ target: 'task-ship', ok: true, changed: true }),
      ]),
    )
    expect(await nodeById(worker, 'task-login')).toMatchObject({ data: { status: 'todo' } })
    expect(await nodeById(worker, 'task-ship')).toBeUndefined()

    // The one-node form refuses and changes nothing.
    const single = await callDelete(worker, {
      nodeId: 'task-login',
      expectedKinds: ['task'],
      expectedState: 'done',
    })
    expect(single.status).not.toBe(0)
    expect(single.error()).toMatchObject({
      code: 'node.unsupported_operation',
      details: {
        reason: 'unexpected_state',
        nodeId: 'task-login',
        state: 'todo',
        expectedState: 'done',
      },
    })
    expect(await nodeById(worker, 'task-login')).toBeTruthy()
  })
})

test('node delete --kind task --state done --all deletes the done tasks of the Space', async () => {
  await withAgentRequest(workspace, async ({ worker, cli }) => {
    const deleted = await cli.run(['node', 'delete', '--kind', 'task', '--state', 'done', '--all'])
    expect(deleted.status, deleted.stderr).toBe(0)
    expect(deleted.json()).toMatchObject({ changed: 2, failed: 0 })
    expect(targets(deleted)).toEqual(['task-login', 'task-ship'])
    expect(await nodeById(worker, 'task-login')).toBeUndefined()
    expect(await nodeById(worker, 'task-ship')).toBeUndefined()
    expect(await nodeById(worker, 'task-docs')).toBeTruthy()
  })
})
