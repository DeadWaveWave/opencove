import { expect, test } from '@playwright/test'
import {
  MAIN,
  REVIEW,
  argvOfNext,
  listNodes,
  note,
  withAgentRequest,
  type CliCaller,
} from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'

test.setTimeout(120_000)

/** A real node ID is a UUID; only that form is looked up outside the named Space. */
const REMOTE = '4e307e00-0000-4000-8000-000000000001'

const notes = [
  note('note-block', 'Blocker', 900, 100),
  note('note-twin-a', 'Twin', 900, 400, 'first'),
  note('note-twin-b', 'Twin', 900, 700, 'second'),
  note(REMOTE, 'Remote', 2500, 100),
]
const workspace = {
  nodes: [
    ...notes,
    {
      id: 'task-builder',
      kind: 'task' as const,
      title: 'Builder',
      position: { x: 1300, y: 100 },
      width: 300,
      height: 200,
      task: {
        requirement: 'Shares its title with the agent window',
        status: 'todo',
        priority: 'medium',
        tags: [],
        linkedAgentNodeId: null,
      },
    },
  ],
  mainNodeIds: ['note-block', 'note-twin-a', 'note-twin-b', 'task-builder'],
  reviewNodeIds: [REMOTE],
}

/** Runs one `next` entry exactly as printed and expects it to succeed. */
async function runs(cli: CliCaller, command: string) {
  const result = await cli.run(argvOfNext(command))
  expect(result.status, `${command}\n${result.stderr}`).toBe(0)
  return result
}

async function titled(worker: WorkerFixture, title: string) {
  return (await listNodes(worker)).filter(node => node.title === title)
}

test('every next command of a selector miss runs as printed', async () => {
  await withAgentRequest(workspace, async ({ worker, cli }) => {
    // A typo'd title on a read: the rebuilt command reads the one near match.
    const typo = await cli.run(['node', 'get', '--node', 'Blockr'])
    expect(typo.status).toBe(1)
    expect(typo.error().next[0]).toBe('opencove node get --node note-block')
    expect((await runs(cli, typo.error().next[0])).json().node.id).toBe('note-block')

    // A typo'd title on a delete: read first, then a dry run; neither removes anything.
    const guessed = await cli.run(['node', 'delete', '--node', 'Blockr'])
    expect(guessed.status).toBe(1)
    expect(guessed.error().next.slice(0, 2)).toEqual([
      'opencove node get --node note-block',
      'opencove node delete --node note-block --dry-run',
    ])
    for (const command of guessed.error().next.slice(0, 2)) {
      await runs(cli, command)
    }
    expect(await titled(worker, 'Blocker')).toHaveLength(1)

    // A title outside the searched Space: the same command with the Space it is in.
    const outside = await cli.run(['node', 'get', '--node', 'Remote', '--space', 'Main'])
    expect(outside.status).toBe(1)
    expect(outside.error().message).toBe(
      'No node titled "Remote" in Space "Main". It is in Space "Review".',
    )
    expect(outside.error().next[0]).toBe(`opencove node get --node ${REMOTE} --space ${REVIEW}`)
    await runs(cli, outside.error().next[0])

    // An exact ID outside the searched Space gets the same answer.
    const exact = await cli.run(['node', 'get', '--node', REMOTE, '--space', 'Main'])
    expect(exact.status).toBe(1)
    expect(exact.error().message).toBe(
      `No node with ID "${REMOTE}" in Space "Main". It is in Space "Review".`,
    )
    expect(exact.error().next[0]).toBe(`opencove node get --node ${REMOTE} --space ${REVIEW}`)
    await runs(cli, exact.error().next[0])

    // An ambiguous title: one command per candidate, each selecting that candidate.
    const twins = await cli.run(['node', 'get', '--node', 'Twin'])
    expect(twins.status).toBe(6)
    const ids = twins.error().candidates.map((candidate: { id: string }) => candidate.id)
    expect(ids.sort()).toEqual(['note-twin-a', 'note-twin-b'])
    for (const [index, command] of (twins.error().next as string[]).slice(0, 2).entries()) {
      expect((await runs(cli, command)).json().node.id).toBe(twins.error().candidates[index].id)
    }

    // --task resolves among tasks: the agent window "Builder" does not make it ambiguous.
    const claimed = await cli.run(['task', 'claim', '--task', 'Builder'])
    expect(claimed.status, claimed.stderr).toBe(0)
    expect(claimed.json().node.id).toBe('task-builder')
  })
})

test('a refused create offers the caller’s own command, and every entry creates one node', async () => {
  await withAgentRequest(workspace, async ({ worker, cli }) => {
    // From Builder's Space "Main", (2500, 900) lies below its sibling "Review": the note would not
    // be inside Review, but Main would have to grow over it.
    const grown = await cli.run([
      'node',
      'create',
      'note',
      '--title',
      'Plan',
      '--x',
      '2500',
      '--y',
      '900',
    ])
    expect(grown.status).toBe(1)
    expect(grown.error()).toMatchObject({
      code: 'layout.would_overlap',
      message:
        'A note at these coordinates would make Space "Main" grow over Space "Review". Nothing was created.',
      next: [
        'opencove node create note --title Plan',
        'opencove node create note --title Plan --x 2500 --y 900 --allow-overlap',
      ],
      details: {
        reason: 'sibling_space_overlap',
        space: { id: REVIEW, name: 'Review' },
        container: { id: MAIN, name: 'Main' },
      },
    })
    expect(JSON.stringify(grown.error().details)).not.toContain('next')

    // (2500, 40) lies inside "Review". From Main that is a membership refusal, never an overlap
    // to waive: no entry offers --allow-overlap.
    const foreign = await cli.run([
      'node',
      'create',
      'note',
      '--title',
      'Plan',
      '--x',
      '2500',
      '--y',
      '40',
    ])
    expect(foreign.status).toBe(2)
    expect(foreign.error()).toMatchObject({
      code: 'common.invalid_input',
      message:
        'These coordinates lie inside Space "Review", but the new note would belong to Space "Main": coordinates never change membership. Nothing was created.',
      details: { reason: 'inside_other_space', space: { id: REVIEW, name: 'Review' } },
    })
    expect(foreign.error().next.join(' ')).not.toContain('--allow-overlap')

    // On the root canvas, (2500, 40) lies inside "Review".
    const inside = await cli.run([
      'node',
      'create',
      'note',
      '--title',
      'Plan',
      '--root-canvas',
      '--x',
      '2500',
      '--y',
      '40',
    ])
    expect(inside.status).toBe(2)
    expect(inside.error()).toMatchObject({
      code: 'common.invalid_input',
      message:
        'These coordinates lie inside Space "Review", but the new note would belong to the root canvas: coordinates never change membership. Nothing was created.',
      details: { reason: 'inside_other_space', space: { id: REVIEW, name: 'Review' } },
    })
    expect(await titled(worker, 'Plan')).toHaveLength(0)

    let count = 0
    for (const command of [
      ...grown.error().next,
      ...foreign.error().next,
      ...inside.error().next,
    ] as string[]) {
      expect(command).not.toMatch(/ {2}|--node(?: |$)/)
      await runs(cli, command)
      count += 1
      expect(await titled(worker, 'Plan'), command).toHaveLength(count)
    }
  })
})
