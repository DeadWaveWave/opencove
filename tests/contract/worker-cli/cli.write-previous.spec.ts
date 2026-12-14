import { expect, test } from '@playwright/test'
import { withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

test('"undo that": a note update returns the old text, a delete returns the removed note', async () => {
  await withAgentRequest({}, async ({ cli }) => {
    const created = await cli.run([
      'node',
      'create',
      'note',
      '--title',
      'Progress',
      '--text',
      'Review started',
    ])
    expect(created.status, created.stderr).toBe(0)
    const note = created.json().node.id as string

    // Update, then apply "previous" with the same command: the text is back.
    const updated = await cli.run(['note', 'update', 'Progress', '--text', 'Review done'])
    expect(updated.status, updated.stderr).toBe(0)
    const previous = updated.json().previous
    expect(previous).toEqual({ data: { text: 'Review started' } })
    const back = await cli.run(['note', 'update', note, '--text', previous.data.text])
    expect(back.status, back.stderr).toBe(0)
    expect(back.json().previous).toEqual({ data: { text: 'Review done' } })
    const read = await cli.run(['note', 'get', note, '--fields', 'data.text'])
    expect(read.status, read.stderr).toBe(0)
    expect(read.json().node.data.text).toBe('Review started')

    // Delete, then create a note from the returned data: the same text.
    const deleted = await cli.run(['node', 'delete', note])
    expect(deleted.status, deleted.stderr).toBe(0)
    const row = deleted.json().results[0]
    expect(row.node.data).toEqual({ kind: 'note', text: 'Review started' })
    const again = await cli.run([
      'node',
      'create',
      'note',
      '--title',
      row.node.title,
      '--text',
      row.node.data.text,
    ])
    expect(again.status, again.stderr).toBe(0)
    const restored = again.json().node.id as string
    const text = await cli.run(['note', 'get', restored, '--fields', 'data.text'])
    expect(text.json().node.data.text).toBe('Review started')
  })
})
