import { expect, test } from '@playwright/test'
import {
  listSpaces,
  expectDisjointSpaces,
  MAIN,
  REVIEW,
  note,
  withAgentRequest,
  listNodes,
  expectAdjacent,
} from './agent-requests.helpers'

test.setTimeout(120_000)

test('"Put a note next to you summarizing what you did" takes one command', async () => {
  await withAgentRequest({}, async ({ worker, agent, cli }) => {
    const result = await cli.run(
      ['node', 'create', 'note', '--near', '@self', '--text-file', '-'],
      {
        stdin: 'Summary: tests pass.\n',
      },
    )
    expect(result.status, result.stderr).toBe(0)
    const created = result.json().node as { id: string }
    const node = (await listNodes(worker)).find(candidate => candidate.id === created.id)!
    expect(node.kind).toBe('note')
    expect(node.spaceId).toBe(MAIN)
    const detail = await worker.invoke<{ node: { data: { text: string } } }>(
      'node.get',
      { nodeId: created.id },
      'query',
    )
    expect(detail.node.data.text).toContain('Summary: tests pass.')
    const self = (await listNodes(worker)).find(candidate => candidate.id === agent.nodeId)!
    expectAdjacent(node.frame, self.frame)
  })
})

test('"Move that note into the Review space" takes one command and coordinates cannot do it', async () => {
  await withAgentRequest(
    { nodes: [note('note-progress', 'Progress', 800, 40, 'Done')], mainNodeIds: ['note-progress'] },
    async ({ worker, cli }) => {
      const before = await listSpaces(worker)
      const review = before.find(space => space.id === REVIEW)!.rect!

      // The old trick: coordinates inside Review would grow Main over it. Refused, nothing changes.
      const trick = await cli.run([
        'node',
        'update',
        '--node',
        'Progress',
        '--x',
        String(review.x + 20),
        '--y',
        String(review.y + 20),
      ])
      expect(trick.status).toBe(2)
      expect(trick.error()).toMatchObject({
        code: 'common.invalid_input',
        details: { reason: 'inside_other_space', spaceId: REVIEW },
      })
      expect(trick.error().next).toContain(`opencove node move --node note-progress --to ${REVIEW}`)
      expect(await listSpaces(worker)).toEqual(before)

      const moved = await cli.run(['node', 'move', '--node', 'Progress', '--to', 'Review'])
      expect(moved.status, moved.stderr).toBe(0)
      expect(moved.json()).toMatchObject({ changed: true, spaceId: REVIEW })

      const after = await listSpaces(worker)
      expect(after.find(space => space.id === REVIEW)!.nodeIds).toContain('note-progress')
      expect(after.find(space => space.id === MAIN)!.nodeIds).not.toContain('note-progress')
      expect(after.find(space => space.id === MAIN)!.rect).toEqual(
        before.find(space => space.id === MAIN)!.rect,
      )
      expectDisjointSpaces(after)
    },
  )
})

test('"Show me everything as a tree" takes one command', async () => {
  await withAgentRequest(
    { nodes: [note('note-progress', 'Progress', 800, 40)], mainNodeIds: ['note-progress'] },
    async ({ cli }) => {
      const tree = await cli.run(['tree'])
      expect(tree.status, tree.stderr).toBe(0)
      expect(tree.stdout).toContain('Main')
      expect(tree.stdout).toContain('Review')
      expect(tree.stdout).toContain('Builder')
      expect(tree.stdout).toContain('Progress')
      expect(tree.stdout).toContain('you')
    },
  )
})

test('"Run the tests in a new terminal and tell me the result" takes one command', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withAgentRequest({}, async ({ worker, cli }) => {
    const run = await cli.run(['terminal', 'run', "sh -c 'echo ok; exit 3'", '--wait'])
    expect(run.status, run.stderr).toBe(1)
    expect(run.stdout, run.stderr).not.toBe('')
    expect(run.json()).toMatchObject({ state: 'exited', exitCode: 3 })
    expect((run.json().outputTail as string[]).join('\n')).toContain('ok')
    const terminal = (await listNodes(worker)).find(node => node.kind === 'terminal')!
    expect(terminal.spaceId).toBe(MAIN)
  })
})
