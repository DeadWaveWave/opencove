import { expect, test } from '@playwright/test'
import { MAIN, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

test('"Copy the meeting notes into the Docs Space" is one command', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const note = await cli.run([
      'node',
      'create',
      'note',
      '--title',
      'Meeting notes',
      '--text',
      'Agenda\nReview the release',
    ])
    expect(note.status, note.stderr).toBe(0)
    const source = note.json().node.id as string
    const space = await cli.run(['space', 'create', '--name', 'Docs'])
    expect(space.status, space.stderr).toBe(0)
    const docs = space.json().id as string

    const copy = await cli.run(['node', 'copy', 'Meeting notes', '--to', 'Docs'])
    expect(copy.status, copy.stderr).toBe(0)
    expect(copy.json()).toMatchObject({
      changed: true,
      copiedFrom: { id: source, title: 'Meeting notes' },
    })
    const copied = copy.json().node.id as string
    expect(copied).not.toBe(source)

    type Read = { node: { spaceId: string | null; title: string; data: { text?: string } } }
    const read = (nodeId: string) => worker.invoke<Read>('node.get', { nodeId }, 'query')
    const [original, duplicate] = await Promise.all([read(source), read(copied)])
    expect(original.node).toMatchObject({ spaceId: MAIN, title: 'Meeting notes' })
    expect(duplicate.node).toMatchObject({
      spaceId: docs,
      title: 'Meeting notes',
      data: { text: 'Agenda\nReview the release' },
    })

    const preview = await cli.run(['node', 'copy', source, '--root-canvas', '--dry-run'])
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.json()).toMatchObject({ dryRun: true, changed: true, workerChecked: false })
    expect(preview.stderr).toContain('the Worker did not check the copy')
  })
})
