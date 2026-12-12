import { expect, test } from '@playwright/test'
import { REVIEW, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

test('"put the deleted note back": the delete row alone re-creates it in its Space, at its place', async () => {
  await withAgentRequest({}, async ({ cli }) => {
    const created = await cli.run([
      'node',
      'create',
      'note',
      '--space',
      REVIEW,
      '--title',
      'Progress',
      '--text',
      'Review started',
      '--x',
      '2500',
      '--y',
      '120',
    ])
    expect(created.status, created.stderr).toBe(0)
    const note = created.json().node.id as string
    const colored = await cli.run(['node', 'update', note, '--color', 'red'])
    expect(colored.status, colored.stderr).toBe(0)
    const before = (await cli.run(['node', 'get', note])).json().node

    // Nothing was saved beforehand: the printed row is all the caller has.
    const deleted = await cli.run(['node', 'delete', note])
    expect(deleted.status, deleted.stderr).toBe(0)
    const row = deleted.json().results[0].node
    expect(row).toMatchObject({
      spaceId: REVIEW,
      frame: before.frame,
      labelColor: 'red',
      data: { kind: 'note', text: 'Review started' },
    })

    const again = await cli.run([
      'node',
      'create',
      'note',
      '--space',
      row.spaceId,
      '--title',
      row.title,
      '--text',
      row.data.text,
      '--frame',
      JSON.stringify(row.frame),
    ])
    expect(again.status, again.stderr).toBe(0)
    const restored = again.json().node.id as string
    // A new node: the old ID is not reused.
    expect(restored).not.toBe(note)
    const recolored = await cli.run(['node', 'update', restored, '--color', row.labelColor])
    expect(recolored.status, recolored.stderr).toBe(0)

    const after = (await cli.run(['node', 'get', restored])).json().node
    expect({
      title: after.title,
      text: after.data.text,
      frame: after.frame,
      spaceId: after.spaceId,
      labelColor: after.labelColor,
    }).toEqual({
      title: before.title,
      text: before.data.text,
      frame: before.frame,
      spaceId: before.spaceId,
      labelColor: before.labelColor,
    })
  })
})
