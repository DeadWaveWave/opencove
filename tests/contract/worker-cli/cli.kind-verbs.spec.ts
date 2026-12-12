import { expect, test } from '@playwright/test'
import { MAIN, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

test('"Mark the task done" and "what does my note say" use the task and note nouns', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const created = async (args: string[]) => {
      const result = await cli.run(args)
      expect(result.status, result.stderr).toBe(0)
      return result.json().node.id as string
    }
    const note = await created(['node', 'create', 'note', '--title', 'Progress', '--text', 'Draft'])
    const task = await created([
      'node',
      'create',
      'task',
      '--title',
      'Review',
      '--requirement',
      'Check the release notes',
    ])

    const read = await cli.run(['note', 'get', 'Progress'])
    expect(read.status, read.stderr).toBe(0)
    expect(read.json().node).toMatchObject({ id: note, data: { kind: 'note', text: 'Draft' } })

    const priority = await cli.run(['task', 'update', 'Review', '--priority', 'high'])
    expect(priority.status, priority.stderr).toBe(0)
    expect(priority.json().node.data).toMatchObject({ priority: 'high' })

    const done = await cli.run(['task', 'done', 'Review'])
    expect(done.status, done.stderr).toBe(0)
    const got = await cli.run(['task', 'get', task])
    expect(got.status, got.stderr).toBe(0)
    expect(got.json().node).toMatchObject({
      spaceId: MAIN,
      data: { kind: 'task', status: 'done', priority: 'high' },
    })

    const text = await cli.run(['note', 'update', 'Progress', '--text', 'Build green'])
    expect(text.status, text.stderr).toBe(0)
    const stored = await worker.invoke<{ node: { data: { text?: string } } }>(
      'node.get',
      { nodeId: note },
      'query',
    )
    expect(stored.node.data.text).toBe('Build green')

    const wrong = await cli.run(['task', 'get', 'Progress'])
    expect(wrong.status).toBe(1)
    expect(wrong.error()).toMatchObject({
      code: 'node.unsupported_operation',
      message: '"Progress" is a note, not a task.',
    })
    expect(wrong.error().next[0]).toBe('opencove task list --project request-project')

    const projects = await cli.run(['project', 'list'])
    expect(projects.status, projects.stderr).toBe(0)
    expect(projects.json()).not.toHaveProperty('activeProjectId')
  })
})

test('task done --dry-run reports the change and writes nothing', async () => {
  await withAgentRequest({}, async ({ cli }) => {
    const created = await cli.run([
      'node',
      'create',
      'task',
      '--title',
      'Review',
      '--requirement',
      'Check the notes',
    ])
    expect(created.status, created.stderr).toBe(0)
    const task = created.json().node.id as string

    const preview = await cli.run(['task', 'done', 'Review', '--dry-run'])
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.json()).toMatchObject({
      changed: true,
      dryRun: true,
      node: { id: task, data: { status: 'done' } },
    })
    const stored = await cli.run(['task', 'get', task])
    expect(stored.json().node.data.status).toBe('todo')

    const done = await cli.run(['task', 'done', 'Review'])
    expect(done.status, done.stderr).toBe(0)
    expect((await cli.run(['task', 'get', task])).json().node.data.status).toBe('done')
  })
})
