import { expect, test } from '@playwright/test'
import { MAIN, REVIEW, nodeByTitle, note, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

test('"Where did I write about the token leak?" finds the note by its text in one command', async () => {
  const progress = note('note-progress', 'Progress', 2420, 40, 'Found a token leak in the logs')
  const scratch = note('note-scratch', 'Scratch', 800, 100, 'Nothing relevant')
  await withAgentRequest(
    { nodes: [progress, scratch], reviewNodeIds: [progress.id], mainNodeIds: [scratch.id] },
    async ({ cli }) => {
      const found = await cli.run(['search', 'TOKEN LEAK'])
      expect(found.status, found.stderr).toBe(0)
      expect(found.json()).toMatchObject({
        query: 'TOKEN LEAK',
        scope: { space: null },
        matchedAll: 1,
        total: 1,
        truncated: false,
        matches: [
          {
            type: 'node',
            id: progress.id,
            kind: 'note',
            title: 'Progress',
            spaceId: REVIEW,
            spaceName: 'Review',
            field: 'text',
            snippet: 'Found a token leak in the logs',
          },
        ],
      })

      const spaces = await cli.run(['search', 'main', '--kind', 'space'])
      expect(spaces.status, spaces.stderr).toBe(0)
      expect(spaces.json().matches).toEqual([
        expect.objectContaining({ type: 'space', id: MAIN, field: 'name' }),
      ])

      const none = await cli.run(['search', 'leak', '--space', 'Main'])
      expect(none.status, none.stderr).toBe(0)
      expect(none.json()).toMatchObject({
        matches: [],
        total: 0,
        scope: { space: { id: MAIN, name: 'Main' } },
      })
    },
  )
})

test('"Turn my Idea note into a task" converts it in place in one command', async () => {
  const idea = note('note-idea', 'Idea', 2420, 40, '  Check the token refresh\nbefore release ')
  await withAgentRequest({ nodes: [idea], reviewNodeIds: [idea.id] }, async ({ worker, cli }) => {
    const preview = await cli.run([
      'node',
      'convert',
      '--node',
      'Idea',
      '--kind',
      'task',
      '--dry-run',
    ])
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.json()).toMatchObject({ changed: true, dryRun: true, node: { kind: 'task' } })
    expect((await nodeByTitle(worker, 'Idea'))?.kind).toBe('note')

    const converted = await cli.run(['node', 'convert', '--node', 'Idea', '--kind', 'task'])
    expect(converted.status, converted.stderr).toBe(0)
    expect(converted.json()).toMatchObject({
      changed: true,
      from: 'note',
      warnings: [],
      node: {
        id: idea.id,
        kind: 'task',
        title: 'Check the token refresh ...',
        spaceId: REVIEW,
        frame: { x: 2420, y: 40 },
        data: { requirement: 'Check the token refresh\nbefore release', status: 'todo' },
      },
    })
    const tasks = await cli.run(['task', 'list', '--space', 'Review'])
    expect(tasks.json().nodes).toEqual([
      {
        id: idea.id,
        title: 'Check the token refresh ...',
        space: 'Review',
        status: 'todo',
        priority: expect.any(String),
      },
    ])

    const again = await cli.run(['node', 'convert', '--node', idea.id, '--kind', 'task'])
    expect(again.status, again.stderr).toBe(0)
    expect(again.json()).toMatchObject({ changed: false, from: 'task' })

    const wrong = await cli.run(['node', 'convert', '--node', idea.id, '--kind', 'website'])
    expect(wrong.status).toBe(2)
  })
})
